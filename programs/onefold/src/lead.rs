//! Finding a new lead for a quiet token: apply, vote, wait, hand over.
use anchor_lang::prelude::*;
use anchor_spl::{
    associated_token::AssociatedToken,
    token::{self, CloseAccount, Mint, Token as TokenProgram, TokenAccount, Transfer},
};

use crate::{
    error::Fault,
    meteora::{curve, full},
    rules::*,
    state::*,
    trade::holds,
};

#[derive(Accounts)]
pub struct StillHere<'info> {
    pub lead: Signer<'info>,
    #[account(mut, seeds = [b"token", token.mint.as_ref()], bump = token.bump, has_one = lead @ Fault::NotLead)]
    pub token: Account<'info, Token>,
}

/// One tap by the lead. Any open application stops.
pub fn still_here(ctx: Context<StillHere>) -> Result<()> {
    ctx.accounts.token.last_seen = Clock::get()?.unix_timestamp;
    Ok(())
}

/// The accounts that show how many tokens are in the pools.
#[derive(Accounts)]
pub struct Pools<'info> {
    /// CHECK: The token's own curve, read with its owner, type and content checked.
    pub curve: UncheckedAccount<'info>,
    pub curve_tokens: Box<Account<'info, TokenAccount>>,
    /// CHECK: The full pool once it exists, read with its owner, type and content checked.
    pub full: Option<UncheckedAccount<'info>>,
    pub full_tokens: Option<Box<Account<'info, TokenAccount>>>,
}

/// Tokens in people's hands: everything that exists minus what is in the pools.
fn outside(token: &Account<Token>, mint: &Account<Mint>, p: &Pools) -> Result<u64> {
    let c = curve::read(&p.curve)?;
    require!(c.mint == token.mint && c.creator == token.key() && c.base_vault == p.curve_tokens.key(), Fault::WrongAccount);
    let mut inside = p.curve_tokens.amount;
    if c.progress == 3 {
        let (pool, tokens) = (p.full.as_ref().ok_or(Fault::WrongAccount)?, p.full_tokens.as_ref().ok_or(Fault::WrongAccount)?);
        require_keys_eq!(full::find(pool, &token.mint)?.vault_a, tokens.key(), Fault::WrongAccount);
        inside = inside.checked_add(tokens.amount).ok_or(Fault::TooLarge)?;
    }
    Ok(mint.supply.saturating_sub(inside))
}

#[derive(Accounts)]
pub struct Apply<'info> {
    #[account(mut)]
    pub applicant: Signer<'info>,
    #[account(mut, seeds = [b"token", token.mint.as_ref()], bump = token.bump)]
    pub token: Box<Account<'info, Token>>,
    #[account(init, payer = applicant, space = 8 + Application::INIT_SPACE, seeds = [b"apply", token.mint.as_ref(), &token.applications.to_le_bytes()], bump)]
    pub application: Box<Account<'info, Application>>,
    #[account(address = token.mint)]
    pub mint: Box<Account<'info, Mint>>,
    /// Voting tokens rest here. Only the person who put them in can take them out. Anybody can create this account
    /// beforehand, because its address is known, so one that is already there is fine.
    #[account(init_if_needed, payer = applicant, associated_token::mint = mint, associated_token::authority = application)]
    pub votes: Box<Account<'info, TokenAccount>>,
    pub pools: Pools<'info>,
    pub token_program: Program<'info, TokenProgram>,
    pub associated_token_program: Program<'info, AssociatedToken>,
    pub system_program: Program<'info, System>,
}

pub fn apply(ctx: Context<Apply>, plan: String) -> Result<()> {
    require!(!plan.trim().is_empty() && plan.len() as u64 <= PLAN_MAX, Fault::BadText);
    let a = ctx.accounts;
    let now = Clock::get()?.unix_timestamp;
    require!(now - a.token.last_seen >= QUIET_DAYS as i64 * DAY, Fault::NotQuiet);
    require_keys_neq!(a.applicant.key(), a.token.lead, Fault::AlreadyLead);
    a.application.set_inner(Application {
        mint: a.token.mint,
        number: a.token.applications,
        applicant: a.applicant.key(),
        opened_at: now,
        vote_ends: now + VOTE_DAYS as i64 * DAY,
        hand_over_at: 0,
        outside: outside(&a.token, &a.mint, &a.pools)?,
        yes: 0,
        no: 0,
        voters: 0,
        stage: Stage::Voting,
        bump: ctx.bumps.application,
        plan,
    });
    a.token.applications = a.token.applications.checked_add(1).ok_or(Fault::TooLarge)?;
    Ok(())
}

fn not_back(token: &Token, application: &Application) -> Result<()> {
    // An application can only open long after the last sign of life, so "the same second" also means that the lead came back.
    require!(token.last_seen < application.opened_at, Fault::LeadIsBack);
    Ok(())
}

#[derive(Accounts)]
pub struct CastVote<'info> {
    #[account(mut)]
    pub voter: Signer<'info>,
    #[account(seeds = [b"token", token.mint.as_ref()], bump = token.bump)]
    pub token: Box<Account<'info, Token>>,
    #[account(mut, seeds = [b"apply", token.mint.as_ref(), &application.number.to_le_bytes()], bump = application.bump)]
    pub application: Box<Account<'info, Application>>,
    #[account(init_if_needed, payer = voter, space = 8 + Vote::INIT_SPACE, seeds = [b"vote", application.key().as_ref(), voter.key().as_ref()], bump)]
    pub vote: Account<'info, Vote>,
    #[account(mut, associated_token::mint = token.mint, associated_token::authority = application)]
    pub votes: Box<Account<'info, TokenAccount>>,
    #[account(mut, token::mint = token.mint)]
    pub from: Box<Account<'info, TokenAccount>>,
    pub token_program: Program<'info, TokenProgram>,
    pub system_program: Program<'info, System>,
}

/// Puts tokens into the vote. The same tokens cannot vote twice because they are in here.
pub fn vote(ctx: Context<CastVote>, yes: bool, amount: u64) -> Result<()> {
    require!(amount > 0, Fault::Zero);
    let a = ctx.accounts;
    not_back(&a.token, &a.application)?;
    require!(a.application.stage == Stage::Voting && Clock::get()?.unix_timestamp < a.application.vote_ends, Fault::VoteOver);
    if a.vote.amount == 0 {
        a.vote.application = a.application.key();
        a.vote.voter = a.voter.key();
        a.vote.yes = yes;
        a.application.voters = a.application.voters.checked_add(1).ok_or(Fault::TooLarge)?;
    }
    require!(a.vote.yes == yes, Fault::OtherSide);
    a.vote.amount = a.vote.amount.checked_add(amount).ok_or(Fault::TooLarge)?;
    let side = if yes { &mut a.application.yes } else { &mut a.application.no };
    *side = side.checked_add(amount).ok_or(Fault::TooLarge)?;
    token::transfer(
        CpiContext::new(
            token::ID,
            Transfer { from: a.from.to_account_info(), to: a.votes.to_account_info(), authority: a.voter.to_account_info() },
        ),
        amount,
    )
}

#[derive(Accounts)]
pub struct TakeBack<'info> {
    #[account(mut)]
    pub voter: Signer<'info>,
    #[account(mut, seeds = [b"apply", application.mint.as_ref(), &application.number.to_le_bytes()], bump = application.bump)]
    pub application: Box<Account<'info, Application>>,
    #[account(mut, close = voter, seeds = [b"vote", application.key().as_ref(), voter.key().as_ref()], bump)]
    pub vote: Account<'info, Vote>,
    #[account(mut, associated_token::mint = application.mint, associated_token::authority = application)]
    pub votes: Box<Account<'info, TokenAccount>>,
    #[account(mut, token::mint = application.mint, token::authority = voter)]
    pub to: Box<Account<'info, TokenAccount>>,
    pub token_program: Program<'info, TokenProgram>,
}

/// Gives all tokens back, at any time. Before the end of the vote the vote goes with them.
pub fn take_back(ctx: Context<TakeBack>) -> Result<()> {
    let a = ctx.accounts;
    let amount = a.vote.amount;
    if a.application.stage == Stage::Voting && Clock::get()?.unix_timestamp < a.application.vote_ends {
        let side = if a.vote.yes { &mut a.application.yes } else { &mut a.application.no };
        *side = side.checked_sub(amount).ok_or(Fault::TooLarge)?;
    }
    a.application.voters = a.application.voters.checked_sub(1).ok_or(Fault::TooLarge)?;
    let number = a.application.number.to_le_bytes();
    token::transfer(
        CpiContext::new_with_signer(
            token::ID,
            Transfer { from: a.votes.to_account_info(), to: a.to.to_account_info(), authority: a.application.to_account_info() },
            &[&[b"apply", a.application.mint.as_ref(), &number, &[a.application.bump]]],
        ),
        amount,
    )
}

#[derive(Accounts)]
pub struct Count<'info> {
    #[account(seeds = [b"token", token.mint.as_ref()], bump = token.bump)]
    pub token: Box<Account<'info, Token>>,
    #[account(mut, seeds = [b"apply", token.mint.as_ref(), &application.number.to_le_bytes()], bump = application.bump)]
    pub application: Box<Account<'info, Application>>,
    #[account(address = token.mint)]
    pub mint: Box<Account<'info, Mint>>,
    pub pools: Pools<'info>,
}

/// Anybody can count once the vote has ended. Counting can only pass a vote, never fail it for good, so nobody can
/// spoil a vote by moving the pool for one moment.
pub fn count(ctx: Context<Count>) -> Result<()> {
    let a = ctx.accounts;
    let now = Clock::get()?.unix_timestamp;
    not_back(&a.token, &a.application)?;
    let p = &mut a.application;
    require!(p.stage == Stage::Voting, Fault::VoteOver);
    require!(now >= p.vote_ends, Fault::VoteOpen);
    require!(now < p.vote_ends + SETTLE_DAYS as i64 * DAY, Fault::TooLate);
    require!(p.yes > p.no, Fault::VotedNo);
    let all = p.outside.max(outside(&a.token, &a.mint, &a.pools)?) as u128;
    let part = p.yes as u128 + p.no as u128;
    require!(part * 10_000 >= all * TURNOUT_BPS as u128, Fault::TooFewVotes);
    p.stage = Stage::Waiting;
    p.hand_over_at = now + WAIT_DAYS as i64 * DAY;
    Ok(())
}

#[derive(Accounts)]
pub struct HandOver<'info> {
    #[account(mut)]
    pub payer: Signer<'info>,
    #[account(mut, seeds = [b"token", token.mint.as_ref()], bump = token.bump)]
    pub token: Box<Account<'info, Token>>,
    #[account(mut, seeds = [b"apply", token.mint.as_ref(), &application.number.to_le_bytes()], bump = application.bump)]
    pub application: Box<Account<'info, Application>>,
    /// Keeps what the old lead earned until now.
    #[account(init_if_needed, payer = payer, space = 8 + Partner::INIT_SPACE, seeds = [b"partner", token.mint.as_ref(), token.lead.as_ref()], bump)]
    pub old_lead: Box<Account<'info, Partner>>,
    /// CHECK: The token's own curve, read with its owner, type and content checked.
    pub curve: UncheckedAccount<'info>,
    /// CHECK: The full pool once it exists, read with its owner, type and content checked.
    pub full: Option<UncheckedAccount<'info>>,
    /// CHECK: The lead's position in the full pool, read with its owner, type and content checked.
    pub position: Option<UncheckedAccount<'info>>,
    /// CHECK: Proves who owns the position.
    pub position_nft: Option<UncheckedAccount<'info>>,
    pub system_program: Program<'info, System>,
}

/// Everything the old lead earned has to be collected before the lead changes, otherwise it would go to the new one.
fn all_collected(a: &HandOver) -> Result<bool> {
    let c = curve::read(&a.curve)?;
    require!(c.mint == a.token.mint && c.creator == a.token.key(), Fault::WrongAccount);
    if c.lead_fee != 0 || (c.progress > 0 && !c.lead_surplus_taken) {
        return Ok(false);
    }
    if c.progress < 3 {
        return Ok(true);
    }
    let pool = a.full.as_ref().ok_or(Fault::WrongAccount)?;
    let position = a.position.as_ref().ok_or(Fault::WrongAccount)?;
    let nft = a.position_nft.as_ref().ok_or(Fault::WrongAccount)?;
    let f = full::find(pool, &a.token.mint)?;
    let p = full::position(position)?;
    require!(
        p.pool == pool.key()
            && holds(nft, &p.nft, &a.token.key())
            // somebody could give the token a tiny second position; the real one holds a large part of the locked pool
            && p.locked >= f.locked / 3,
        Fault::WrongAccount
    );
    Ok(p.waiting == 0 && full::earned(p.seen, f.per_unit, p.liquidity) == Some(0))
}

pub fn hand_over(ctx: Context<HandOver>) -> Result<()> {
    let a = ctx.accounts;
    let now = Clock::get()?.unix_timestamp;
    not_back(&a.token, &a.application)?;
    require!(a.application.stage == Stage::Waiting && now >= a.application.hand_over_at, Fault::TooEarly);
    require!(all_collected(a)?, Fault::CollectFirst);
    let old = &mut a.old_lead;
    if old.wallet == Pubkey::default() {
        old.mint = a.token.mint;
        old.wallet = a.token.lead;
        old.since = now;
        old.bump = ctx.bumps.old_lead;
    }
    let due = a.token.lead_due;
    old.pool_due = old.pool_due.checked_add(due).ok_or(Fault::TooLarge)?;
    a.token.partners_due = a.token.partners_due.checked_add(due).ok_or(Fault::TooLarge)?;
    a.token.lead_due = 0;
    a.token.lead_total = 0;
    emit!(LeadChanged { mint: a.token.mint, from: a.token.lead, to: a.application.applicant });
    a.token.lead = a.application.applicant;
    a.token.last_seen = now;
    a.application.stage = Stage::Done;
    Ok(())
}

#[derive(Accounts)]
pub struct CloseApplication<'info> {
    /// CHECK: Gets back the rent they paid.
    #[account(mut, address = application.applicant @ Fault::WrongAccount)]
    pub applicant: UncheckedAccount<'info>,
    #[account(seeds = [b"token", token.mint.as_ref()], bump = token.bump)]
    pub token: Box<Account<'info, Token>>,
    #[account(mut, close = applicant, seeds = [b"apply", token.mint.as_ref(), &application.number.to_le_bytes()], bump = application.bump)]
    pub application: Box<Account<'info, Application>>,
    #[account(mut, associated_token::mint = token.mint, associated_token::authority = application)]
    pub votes: Box<Account<'info, TokenAccount>>,
    /// Tokens that somebody sent in by mistake, without voting, end up here.
    #[account(mut, token::mint = token.mint, token::authority = applicant)]
    pub rest: Option<Box<Account<'info, TokenAccount>>>,
    pub token_program: Program<'info, TokenProgram>,
}

/// Cleans up a finished application once everybody has their tokens back.
pub fn close_application(ctx: Context<CloseApplication>) -> Result<()> {
    let a = ctx.accounts;
    let p = &a.application;
    let over = match p.stage {
        Stage::Voting => Clock::get()?.unix_timestamp >= p.vote_ends + SETTLE_DAYS as i64 * DAY,
        Stage::Waiting => false,
        Stage::Done => true,
    } || a.token.last_seen >= p.opened_at;
    require!(over, Fault::TooEarly);
    require!(p.voters == 0, Fault::StillVotes);
    let number = p.number.to_le_bytes();
    let seeds: &[&[&[u8]]] = &[&[b"apply", p.mint.as_ref(), &number, &[p.bump]]];
    if a.votes.amount > 0 {
        let rest = a.rest.as_ref().ok_or(Fault::WrongAccount)?;
        token::transfer(
            CpiContext::new_with_signer(
                token::ID,
                Transfer { from: a.votes.to_account_info(), to: rest.to_account_info(), authority: p.to_account_info() },
                seeds,
            ),
            a.votes.amount,
        )?;
    }
    token::close_account(CpiContext::new_with_signer(
        token::ID,
        CloseAccount { account: a.votes.to_account_info(), destination: a.applicant.to_account_info(), authority: p.to_account_info() },
        seeds,
    ))
}
