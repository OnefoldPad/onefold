//! Bringing copies home together. Copies rest in the group until it runs, everybody can take theirs back until then,
//! and everybody gets the same price.
use anchor_lang::{prelude::*, Discriminator};
use anchor_spl::{
    associated_token::AssociatedToken,
    token_2022::spl_token_2022::{
        extension::{BaseStateWithExtensions, ExtensionType, StateWithExtensions},
        state::Mint as RawMint,
    },
    token_interface::{self, CloseAccount, Mint, TokenAccount, TokenInterface, TransferChecked},
};
use solana_instructions_sysvar::{load_current_index_checked, load_instruction_at_checked};

use crate::{check, error::Fault, rules::*, state::*};

/// Only plain tokens. Hooks, transfer fees, frozen starts or somebody with power over all balances are refused.
fn plain(mint: &AccountInfo) -> Result<()> {
    let data = mint.try_borrow_data()?;
    let state = StateWithExtensions::<RawMint>::unpack(&data).map_err(|_| Fault::OddToken)?;
    let kinds = state.get_extension_types().map_err(|_| Fault::OddToken)?;
    let fine = |k: &ExtensionType| {
        matches!(
            k,
            ExtensionType::MetadataPointer
                | ExtensionType::TokenMetadata
                | ExtensionType::GroupPointer
                | ExtensionType::GroupMemberPointer
                | ExtensionType::TokenGroup
                | ExtensionType::TokenGroupMember
        )
    };
    require!(kinds.iter().all(fine), Fault::OddToken);
    Ok(())
}

#[allow(clippy::too_many_arguments)]
fn send<'info>(
    program: &Interface<'info, TokenInterface>,
    mint: &InterfaceAccount<'info, Mint>,
    from: &InterfaceAccount<'info, TokenAccount>,
    to: AccountInfo<'info>,
    authority: AccountInfo<'info>,
    amount: u64,
    seeds: &[&[&[u8]]],
) -> Result<()> {
    token_interface::transfer_checked(
        CpiContext::new_with_signer(
            program.key(),
            TransferChecked { from: from.to_account_info(), mint: mint.to_account_info(), to, authority },
            seeds,
        ),
        amount,
        mint.decimals,
    )
}

macro_rules! group_seeds {
    ($g:expr) => {
        &[&[b"group", $g.starter.as_ref(), &$g.number.to_le_bytes(), &[$g.bump]]]
    };
}

/// What `amount` copies are worth at the group's lowest price, rounded up.
fn floor_for(group: &Group, amount: u64) -> Result<u64> {
    let least = (group.floor as u128 * amount as u128).div_ceil(group.cap as u128);
    u64::try_from(least).map_err(|_| Fault::TooLarge.into())
}

#[derive(Accounts)]
#[instruction(number: u64)]
pub struct OpenGroup<'info> {
    #[account(mut)]
    pub starter: Signer<'info>,
    #[account(seeds = [b"settings"], bump = settings.bump)]
    pub settings: Box<Account<'info, Settings>>,
    #[account(init, payer = starter, space = 8 + Group::INIT_SPACE, seeds = [b"group", starter.key().as_ref(), &number.to_le_bytes()], bump)]
    pub group: Box<Account<'info, Group>>,
    #[account(mint::token_program = copy_program)]
    pub copy: Box<InterfaceAccount<'info, Mint>>,
    #[account(mint::token_program = first_program)]
    pub first: Box<InterfaceAccount<'info, Mint>>,
    // Anybody can create these two beforehand, because their addresses are known, so existing ones are fine.
    #[account(init_if_needed, payer = starter, associated_token::mint = copy, associated_token::authority = group, associated_token::token_program = copy_program)]
    pub copies: Box<InterfaceAccount<'info, TokenAccount>>,
    #[account(init_if_needed, payer = starter, associated_token::mint = first, associated_token::authority = group, associated_token::token_program = first_program)]
    pub firsts: Box<InterfaceAccount<'info, TokenAccount>>,
    pub copy_program: Interface<'info, TokenInterface>,
    pub first_program: Interface<'info, TokenInterface>,
    pub associated_token_program: Program<'info, AssociatedToken>,
    pub system_program: Program<'info, System>,
    /// CHECK: The list of instructions in this transaction.
    #[account(address = crate::check::INSTRUCTIONS)]
    pub instructions: UncheckedAccount<'info>,
}

/// The engine signs that `copy` is a copy of `first` and what the lowest price is, so a group cannot be a trap.
#[allow(clippy::too_many_arguments)]
pub fn open_group(ctx: Context<OpenGroup>, number: u64, floor: u64, cap: u64, seconds: i64, expires: i64, at: u8) -> Result<()> {
    let a = ctx.accounts;
    require!(floor > 0 && cap > 0, Fault::Zero);
    require!(a.copy.key() != a.first.key(), Fault::WrongAccount);
    require!(seconds >= 0 && seconds <= GROUP_MAX_DAYS as i64 * DAY, Fault::TooLarge);
    plain(&a.copy.to_account_info())?;
    plain(&a.first.to_account_info())?;
    let message = check::group_message(&a.starter.key(), &a.copy.key(), &a.first.key(), floor, cap, expires);
    check::signed(&a.instructions, at, &a.settings.checker, &message, expires)?;
    let runs_at = Clock::get()?.unix_timestamp + seconds;
    a.group.set_inner(Group {
        copy: a.copy.key(),
        first: a.first.key(),
        starter: a.starter.key(),
        number,
        floor,
        cap,
        joined: 0,
        received: 0,
        runs_at,
        ends_at: runs_at + DAY,
        people: 0,
        stage: GroupStage::Open,
        before: 0,
        needed: 0,
        bump: ctx.bumps.group,
    });
    Ok(())
}

#[derive(Accounts)]
pub struct InGroup<'info> {
    #[account(mut)]
    pub owner: Signer<'info>,
    #[account(mut, seeds = [b"group", group.starter.as_ref(), &group.number.to_le_bytes()], bump = group.bump)]
    pub group: Box<Account<'info, Group>>,
    #[account(init_if_needed, payer = owner, space = 8 + Ticket::INIT_SPACE, seeds = [b"ticket", group.key().as_ref(), owner.key().as_ref()], bump)]
    pub ticket: Account<'info, Ticket>,
    #[account(address = group.copy)]
    pub copy: Box<InterfaceAccount<'info, Mint>>,
    #[account(mut, associated_token::mint = copy, associated_token::authority = group, associated_token::token_program = copy_program)]
    pub copies: Box<InterfaceAccount<'info, TokenAccount>>,
    #[account(mut, token::mint = copy, token::authority = owner, token::token_program = copy_program)]
    pub from: Box<InterfaceAccount<'info, TokenAccount>>,
    pub copy_program: Interface<'info, TokenInterface>,
    pub system_program: Program<'info, System>,
}

pub fn join_group(ctx: Context<InGroup>, amount: u64) -> Result<()> {
    require!(amount > 0, Fault::Zero);
    let a = ctx.accounts;
    let g = &mut a.group;
    // Joining ends when the group may run, so that a late joiner cannot upset a run that is on its way.
    require!(g.stage == GroupStage::Open && Clock::get()?.unix_timestamp < g.runs_at, Fault::GroupClosed);
    g.joined = g.joined.checked_add(amount).ok_or(Fault::TooLarge)?;
    require!(g.joined <= g.cap, Fault::GroupFull);
    if a.ticket.amount == 0 {
        a.ticket.group = g.key();
        a.ticket.owner = a.owner.key();
        g.people = g.people.checked_add(1).ok_or(Fault::TooLarge)?;
    }
    a.ticket.amount = a.ticket.amount.checked_add(amount).ok_or(Fault::TooLarge)?;
    send(&a.copy_program, &a.copy, &a.from, a.copies.to_account_info(), a.owner.to_account_info(), amount, &[])
}

#[derive(Accounts)]
pub struct OutOfGroup<'info> {
    #[account(mut)]
    pub owner: Signer<'info>,
    #[account(mut, seeds = [b"group", group.starter.as_ref(), &group.number.to_le_bytes()], bump = group.bump)]
    pub group: Box<Account<'info, Group>>,
    #[account(mut, close = owner, seeds = [b"ticket", group.key().as_ref(), owner.key().as_ref()], bump)]
    pub ticket: Account<'info, Ticket>,
    /// The copy before the swap, the first token after it.
    pub mint: Box<InterfaceAccount<'info, Mint>>,
    #[account(mut, associated_token::mint = mint, associated_token::authority = group, associated_token::token_program = mint_program)]
    pub held: Box<InterfaceAccount<'info, TokenAccount>>,
    #[account(mut, token::mint = mint, token::authority = owner, token::token_program = mint_program)]
    pub to: Box<InterfaceAccount<'info, TokenAccount>>,
    pub mint_program: Interface<'info, TokenInterface>,
}

/// Before the swap this gives all copies back. After it, it pays out the first token, everybody at the same price.
pub fn leave_group(ctx: Context<OutOfGroup>) -> Result<()> {
    let a = ctx.accounts;
    let mine = a.ticket.amount;
    let g = &mut a.group;
    let amount = match g.stage {
        GroupStage::Running => return Err(Fault::GroupClosed.into()),
        GroupStage::Open => {
            require_keys_eq!(a.mint.key(), g.copy, Fault::WrongAccount);
            g.joined = g.joined.checked_sub(mine).ok_or(Fault::TooLarge)?;
            mine
        }
        GroupStage::Done => {
            require_keys_eq!(a.mint.key(), g.first, Fault::WrongAccount);
            (mine as u128 * g.received as u128 / g.joined as u128) as u64
        }
    };
    g.people = g.people.checked_sub(1).ok_or(Fault::TooLarge)?;
    send(&a.mint_program, &a.mint, &a.held, a.to.to_account_info(), a.group.to_account_info(), amount, group_seeds!(a.group))
}

#[derive(Accounts)]
pub struct StartRun<'info> {
    pub runner: Signer<'info>,
    #[account(seeds = [b"settings"], bump = settings.bump)]
    pub settings: Box<Account<'info, Settings>>,
    #[account(mut, seeds = [b"group", group.starter.as_ref(), &group.number.to_le_bytes()], bump = group.bump)]
    pub group: Box<Account<'info, Group>>,
    #[account(address = group.copy)]
    pub copy: Box<InterfaceAccount<'info, Mint>>,
    #[account(mut, associated_token::mint = copy, associated_token::authority = group, associated_token::token_program = copy_program)]
    pub copies: Box<InterfaceAccount<'info, TokenAccount>>,
    #[account(associated_token::mint = group.first, associated_token::authority = group, associated_token::token_program = first_program)]
    pub firsts: Box<InterfaceAccount<'info, TokenAccount>>,
    #[account(mut, token::mint = copy, token::authority = runner, token::token_program = copy_program)]
    pub to: Box<InterfaceAccount<'info, TokenAccount>>,
    pub copy_program: Interface<'info, TokenInterface>,
    pub first_program: Interface<'info, TokenInterface>,
    /// CHECK: The list of instructions in this transaction.
    #[account(address = crate::check::INSTRUCTIONS)]
    pub instructions: UncheckedAccount<'info>,
}

/// Hands the copies to whoever runs the group, but only inside a transaction that also finishes it. If the finish is
/// missing or brings too little, the whole transaction fails and nothing has moved.
pub fn start_run(ctx: Context<StartRun>, least: u64, expires: i64, at: u8) -> Result<()> {
    let a = ctx.accounts;
    let now = Clock::get()?.unix_timestamp;
    let g = &mut a.group;
    require!(g.stage == GroupStage::Open && g.joined > 0 && now < g.ends_at, Fault::GroupClosed);
    require!(now >= g.runs_at || g.joined == g.cap, Fault::TooEarly);
    check::signed(&a.instructions, at, &a.settings.checker, &check::price_message(&g.key(), g.joined, least, expires), expires)?;
    finish_follows(&a.instructions, &g.key())?;
    g.needed = floor_for(g, g.joined)?.max(least);
    g.before = a.firsts.amount;
    g.stage = GroupStage::Running;
    let amount = g.joined;
    send(&a.copy_program, &a.copy, &a.copies, a.to.to_account_info(), a.group.to_account_info(), amount, group_seeds!(a.group))
}

fn finish_follows(sysvar: &AccountInfo, group: &Pubkey) -> Result<()> {
    let current = load_current_index_checked(sysvar)? as usize;
    // Started from inside another program, the list would not show what really happens.
    let me = load_instruction_at_checked(current, sysvar)?;
    require!(me.program_id == crate::ID && me.data[..8] == *crate::instruction::StartRun::DISCRIMINATOR, Fault::NoFinish);
    for n in current + 1..current + 24 {
        let Ok(ix) = load_instruction_at_checked(n, sysvar) else { break };
        if ix.program_id == crate::ID
            && ix.data.len() >= 8
            && ix.data[..8] == *crate::instruction::FinishRun::DISCRIMINATOR
            && ix.accounts.first().is_some_and(|m| m.pubkey == *group)
        {
            return Ok(());
        }
    }
    err!(Fault::NoFinish)
}

#[derive(Accounts)]
pub struct FinishRun<'info> {
    #[account(mut, seeds = [b"group", group.starter.as_ref(), &group.number.to_le_bytes()], bump = group.bump)]
    pub group: Box<Account<'info, Group>>,
    #[account(associated_token::mint = group.first, associated_token::authority = group, associated_token::token_program = first_program)]
    pub firsts: Box<InterfaceAccount<'info, TokenAccount>>,
    pub first_program: Interface<'info, TokenInterface>,
}

pub fn finish_run(ctx: Context<FinishRun>) -> Result<()> {
    let a = ctx.accounts;
    let g = &mut a.group;
    require!(g.stage == GroupStage::Running, Fault::GroupClosed);
    let received = a.firsts.amount.saturating_sub(g.before);
    require!(received >= g.needed, Fault::BadPrice);
    g.received = received;
    g.stage = GroupStage::Done;
    emit!(GroupMoved { group: g.key(), joined: g.joined, received });
    Ok(())
}

#[derive(Accounts)]
pub struct CloseGroup<'info> {
    /// CHECK: Gets back the rent they paid.
    #[account(mut, address = group.starter @ Fault::WrongAccount)]
    pub starter: UncheckedAccount<'info>,
    #[account(mut, close = starter, seeds = [b"group", group.starter.as_ref(), &group.number.to_le_bytes()], bump = group.bump)]
    pub group: Box<Account<'info, Group>>,
    #[account(address = group.copy)]
    pub copy: Box<InterfaceAccount<'info, Mint>>,
    #[account(address = group.first)]
    pub first: Box<InterfaceAccount<'info, Mint>>,
    #[account(mut, associated_token::mint = copy, associated_token::authority = group, associated_token::token_program = copy_program)]
    pub copies: Box<InterfaceAccount<'info, TokenAccount>>,
    #[account(mut, associated_token::mint = first, associated_token::authority = group, associated_token::token_program = first_program)]
    pub firsts: Box<InterfaceAccount<'info, TokenAccount>>,
    /// Rounding dust and tokens that somebody sent in by mistake.
    #[account(mut, token::mint = copy, token::authority = starter, token::token_program = copy_program)]
    pub copy_rest: Option<Box<InterfaceAccount<'info, TokenAccount>>>,
    #[account(mut, token::mint = first, token::authority = starter, token::token_program = first_program)]
    pub first_rest: Option<Box<InterfaceAccount<'info, TokenAccount>>>,
    pub copy_program: Interface<'info, TokenInterface>,
    pub first_program: Interface<'info, TokenInterface>,
}

/// Cleans up once everybody has taken what is theirs.
pub fn close_group(ctx: Context<CloseGroup>) -> Result<()> {
    let a = ctx.accounts;
    require!(a.group.people == 0, Fault::StillPeople);
    require!(
        a.group.stage == GroupStage::Done || Clock::get()?.unix_timestamp >= a.group.ends_at,
        Fault::TooEarly
    );
    let seeds: &[&[&[u8]]] = group_seeds!(a.group);
    for (held, rest, mint, program) in [
        (&a.copies, &a.copy_rest, &a.copy, &a.copy_program),
        (&a.firsts, &a.first_rest, &a.first, &a.first_program),
    ] {
        if held.amount > 0 {
            let to = rest.as_ref().ok_or(Fault::WrongAccount)?;
            send(program, mint, held, to.to_account_info(), a.group.to_account_info(), held.amount, seeds)?;
        }
        token_interface::close_account(CpiContext::new_with_signer(
            program.key(),
            CloseAccount { account: held.to_account_info(), destination: a.starter.to_account_info(), authority: a.group.to_account_info() },
            seeds,
        ))?;
    }
    Ok(())
}
