//! Fees come out of Meteora's pools into the token's vault, and from there to the lead, the partners and the project.
use anchor_lang::prelude::*;
use anchor_spl::{
    associated_token::get_associated_token_address,
    token::{self, Burn, Mint, Token as TokenProgram, TokenAccount, Transfer},
};

use crate::{
    error::Fault,
    fees_address,
    meteora::{self, curve, full, WSOL},
    state::*,
    trade::holds,
};

#[derive(Accounts)]
pub struct Collect<'info> {
    #[account(mut, seeds = [b"token", token.mint.as_ref()], bump = token.bump)]
    pub token: Box<Account<'info, Token>>,
    /// CHECK: An address of this program that only collects fees.
    #[account(seeds = [b"fees"], bump)]
    pub fees: UncheckedAccount<'info>,
    #[account(mut, address = get_associated_token_address(&token.key(), &WSOL) @ Fault::WrongAccount)]
    pub vault: Box<Account<'info, TokenAccount>>,
    /// CHECK: Fees are only taken in SOL, so nothing is ever sent here. The pool's program wants to see one.
    #[account(mut)]
    pub spare: UncheckedAccount<'info>,
    /// CHECK: Read with its owner, type and content checked.
    #[account(mut)]
    pub pool: UncheckedAccount<'info>,
    /// CHECK: Checked by the pool's program.
    #[account(mut)]
    pub base_vault: UncheckedAccount<'info>,
    /// CHECK: Checked by the pool's program.
    #[account(mut)]
    pub quote_vault: UncheckedAccount<'info>,
    #[account(address = token.mint)]
    pub mint: Box<Account<'info, Mint>>,
    /// CHECK: Wrapped SOL.
    #[account(address = WSOL)]
    pub wsol: UncheckedAccount<'info>,
    pub token_program: Program<'info, TokenProgram>,
    /// CHECK: Checked by the pool's program.
    pub authority: UncheckedAccount<'info>,
    /// CHECK: Checked by the pool's program.
    pub events: UncheckedAccount<'info>,
    /// CHECK: One of Meteora's two programs, compared before the call.
    pub program: UncheckedAccount<'info>,
    /// CHECK: The curve's settings on the curve, a position in the full pool.
    #[account(mut)]
    pub extra: UncheckedAccount<'info>,
    /// CHECK: Only for the full pool: proves who owns the position.
    pub position_nft: Option<UncheckedAccount<'info>>,
}

impl<'info> Collect<'info> {
    /// Runs one call that pays into the vault and returns how much came in.
    fn pull(&mut self, data: Vec<u8>, accounts: &[(AccountInfo<'info>, bool, bool)], seeds: &[&[u8]]) -> Result<u64> {
        let before = self.vault.amount;
        meteora::call(self.program.key(), data, accounts, &[seeds])?;
        self.vault.reload()?;
        Ok(self.vault.amount.saturating_sub(before))
    }

    fn book_for_lead(&mut self, amount: u64) -> Result<()> {
        self.token.lead_due = self.token.lead_due.checked_add(amount).ok_or(Fault::TooLarge)?;
        self.token.lead_total = self.token.lead_total.checked_add(amount).ok_or(Fault::TooLarge)?;
        Ok(())
    }

    fn check_curve(&self) -> Result<curve::Pool> {
        require_keys_eq!(self.program.key(), curve::ID, Fault::WrongAccount);
        let pool = curve::read(&self.pool)?;
        require!(pool.mint == self.token.mint && pool.creator == self.token.key(), Fault::WrongAccount);
        Ok(pool)
    }
}

/// Anybody may start this. It moves what the curve booked for the lead and for the project into the token's vault.
pub fn collect_curve(ctx: Context<Collect>) -> Result<()> {
    let fees_bump = [ctx.bumps.fees];
    let a = ctx.accounts;
    a.check_curve()?;
    let (mint, bump) = (a.token.mint, [a.token.bump]);
    let all = [u64::MAX.to_le_bytes(); 2].concat();
    for lead in [true, false] {
        let mut list = vec![(a.authority.to_account_info(), false, false)];
        if !lead {
            list.push((a.extra.to_account_info(), false, false));
        }
        list.extend([
            (a.pool.to_account_info(), true, false),
            (a.spare.to_account_info(), true, false),
            (a.vault.to_account_info(), true, false),
            (a.base_vault.to_account_info(), true, false),
            (a.quote_vault.to_account_info(), true, false),
            (a.mint.to_account_info(), false, false),
            (a.wsol.to_account_info(), false, false),
            (if lead { a.token.to_account_info() } else { a.fees.to_account_info() }, false, true),
            (a.token_program.to_account_info(), false, false),
            (a.token_program.to_account_info(), false, false),
            (a.events.to_account_info(), false, false),
            (a.program.to_account_info(), false, false),
        ]);
        let head = if lead { curve::LEAD_FEE } else { curve::PROJECT_FEE };
        let data = [&head[..], &all].concat();
        if lead {
            let got = a.pull(data, &list, &[b"token", mint.as_ref(), &bump])?;
            a.book_for_lead(got)?;
        } else {
            a.pull(data, &list, &[b"fees", &fees_bump])?;
        }
    }
    Ok(())
}

/// The last buy on the curve can bring a little more SOL than the curve needed. This collects that part, once.
pub fn collect_surplus(ctx: Context<Collect>) -> Result<()> {
    let fees_bump = [ctx.bumps.fees];
    let a = ctx.accounts;
    a.check_curve()?;
    let (mint, bump) = (a.token.mint, [a.token.bump]);
    for lead in [true, false] {
        let list = vec![
            (a.authority.to_account_info(), false, false),
            (a.extra.to_account_info(), false, false),
            (a.pool.to_account_info(), true, false),
            (a.vault.to_account_info(), true, false),
            (a.quote_vault.to_account_info(), true, false),
            (a.wsol.to_account_info(), false, false),
            (if lead { a.token.to_account_info() } else { a.fees.to_account_info() }, false, true),
            (a.token_program.to_account_info(), false, false),
            (a.events.to_account_info(), false, false),
            (a.program.to_account_info(), false, false),
        ];
        if lead {
            let got = a.pull(curve::LEAD_SURPLUS.to_vec(), &list, &[b"token", mint.as_ref(), &bump])?;
            a.book_for_lead(got)?;
        } else {
            a.pull(curve::PROJECT_SURPLUS.to_vec(), &list, &[b"fees", &fees_bump])?;
        }
    }
    Ok(())
}

/// The same for one position in the full pool. Whose fees these are follows from who owns the position.
pub fn collect_full(ctx: Context<Collect>) -> Result<()> {
    let fees_bump = [ctx.bumps.fees];
    let a = ctx.accounts;
    require_keys_eq!(a.program.key(), full::ID, Fault::WrongAccount);
    full::find(&a.pool, &a.token.mint)?;
    let position = full::position(&a.extra)?;
    require_keys_eq!(position.pool, a.pool.key(), Fault::WrongAccount);
    let nft = a.position_nft.as_ref().ok_or(Fault::WrongAccount)?.to_account_info();
    let (mint, bump) = (a.token.mint, [a.token.bump]);
    let lead = holds(&nft, &position.nft, &a.token.key());
    require!(lead || holds(&nft, &position.nft, &a.fees.key()), Fault::WrongAccount);
    let list = vec![
        (a.authority.to_account_info(), false, false),
        (a.pool.to_account_info(), false, false),
        (a.extra.to_account_info(), true, false),
        (a.spare.to_account_info(), true, false),
        (a.vault.to_account_info(), true, false),
        (a.base_vault.to_account_info(), true, false),
        (a.quote_vault.to_account_info(), true, false),
        (a.mint.to_account_info(), false, false),
        (a.wsol.to_account_info(), false, false),
        (nft, false, false),
        (if lead { a.token.to_account_info() } else { a.fees.to_account_info() }, false, true),
        (a.token_program.to_account_info(), false, false),
        (a.token_program.to_account_info(), false, false),
        (a.events.to_account_info(), false, false),
        (a.program.to_account_info(), false, false),
    ];
    if lead {
        let got = a.pull(full::TAKE_FEE.to_vec(), &list, &[b"token", mint.as_ref(), &bump])?;
        a.book_for_lead(got)?;
    } else {
        a.pull(full::TAKE_FEE.to_vec(), &list, &[b"fees", &fees_bump])?;
    }
    Ok(())
}

#[derive(Accounts)]
pub struct Take<'info> {
    pub signer: Signer<'info>,
    #[account(mut, seeds = [b"token", token.mint.as_ref()], bump = token.bump)]
    pub token: Account<'info, Token>,
    #[account(mut, address = get_associated_token_address(&token.key(), &WSOL) @ Fault::WrongAccount)]
    pub vault: Account<'info, TokenAccount>,
    #[account(mut, token::mint = WSOL)]
    pub to: Account<'info, TokenAccount>,
    /// Only for a partner.
    #[account(mut, seeds = [b"partner", token.mint.as_ref(), signer.key().as_ref()], bump = partner.bump)]
    pub partner: Option<Account<'info, Partner>>,
    /// Only for the project's part.
    #[account(seeds = [b"settings"], bump = settings.bump)]
    pub settings: Option<Account<'info, Settings>>,
    pub token_program: Program<'info, TokenProgram>,
}

impl<'info> Take<'info> {
    fn pay(&self, amount: u64) -> Result<()> {
        require!(amount > 0, Fault::Nothing);
        token::transfer(
            CpiContext::new_with_signer(
                token::ID,
                Transfer { from: self.vault.to_account_info(), to: self.to.to_account_info(), authority: self.token.to_account_info() },
                &[&[b"token", self.token.mint.as_ref(), &[self.token.bump]]],
            ),
            amount,
        )
    }
}

pub fn take_lead(ctx: Context<Take>) -> Result<()> {
    let a = ctx.accounts;
    require_keys_eq!(a.signer.key(), a.token.lead, Fault::NotLead);
    require_keys_eq!(a.to.owner, a.signer.key(), Fault::WrongAccount);
    let amount = a.token.lead_due.min(a.vault.amount);
    a.token.lead_due -= amount;
    a.token.last_seen = Clock::get()?.unix_timestamp;
    a.pay(amount)
}

pub fn take_partner(ctx: Context<Take>) -> Result<()> {
    let a = ctx.accounts;
    require_keys_eq!(a.to.owner, a.signer.key(), Fault::WrongAccount);
    let partner = a.partner.as_mut().ok_or(Fault::WrongAccount)?;
    let amount = partner.pool_due.min(a.vault.amount);
    partner.pool_due -= amount;
    partner.taken = partner.taken.saturating_add(amount);
    a.token.partners_due = a.token.partners_due.checked_sub(amount).ok_or(Fault::TooLarge)?;
    a.pay(amount)
}

/// The project can only take what is left after everything that is written down for the lead and the partners.
pub fn take_project(ctx: Context<Take>) -> Result<()> {
    let a = ctx.accounts;
    let settings = a.settings.as_ref().ok_or(Fault::WrongAccount)?;
    require_keys_eq!(a.to.owner, settings.treasury, Fault::WrongAccount);
    let owed = a.token.lead_due.checked_add(a.token.partners_due).ok_or(Fault::TooLarge)?;
    a.pay(a.vault.amount.saturating_sub(owed))
}

#[derive(Accounts)]
pub struct TakeLink<'info> {
    #[account(mut)]
    pub wallet: Signer<'info>,
    #[account(mut, seeds = [b"partner", partner.mint.as_ref(), wallet.key().as_ref()], bump = partner.bump)]
    pub partner: Account<'info, Partner>,
}

pub fn take_link(ctx: Context<TakeLink>) -> Result<()> {
    let a = ctx.accounts;
    let amount = a.partner.link_due;
    require!(amount > 0, Fault::Nothing);
    a.partner.link_due = 0;
    a.partner.taken = a.partner.taken.saturating_add(amount);
    a.partner.sub_lamports(amount)?;
    a.wallet.add_lamports(amount)?;
    Ok(())
}

#[derive(Accounts)]
pub struct BurnRest<'info> {
    /// CHECK: An address of this program that only collects fees.
    #[account(seeds = [b"fees"], bump)]
    pub fees: UncheckedAccount<'info>,
    #[account(mut)]
    pub mint: Account<'info, Mint>,
    #[account(mut, token::mint = mint, token::authority = fees)]
    pub rest: Account<'info, TokenAccount>,
    pub token_program: Program<'info, TokenProgram>,
}

/// Tokens that the curve did not sell are sent to the fee address by Meteora. They can only be burned.
pub fn burn_rest(ctx: Context<BurnRest>) -> Result<()> {
    let a = ctx.accounts;
    require_keys_eq!(a.fees.key(), fees_address(), Fault::WrongAccount);
    require!(a.rest.amount > 0, Fault::Nothing);
    token::burn(
        CpiContext::new_with_signer(
            token::ID,
            Burn { mint: a.mint.to_account_info(), from: a.rest.to_account_info(), authority: a.fees.to_account_info() },
            &[&[b"fees", &[ctx.bumps.fees]]],
        ),
        a.rest.amount,
    )
}
