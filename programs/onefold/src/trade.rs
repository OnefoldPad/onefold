use anchor_lang::{prelude::*, system_program};
use anchor_spl::{associated_token::get_associated_token_address, token::{Mint, Token as TokenProgram, TokenAccount}};

use crate::{
    error::Fault,
    meteora::{self, curve, full, WSOL},
    rules::*,
    state::*,
};

#[derive(Accounts)]
pub struct Join<'info> {
    #[account(mut)]
    pub wallet: Signer<'info>,
    pub mint: InterfaceAccount<'info, anchor_spl::token_interface::Mint>,
    #[account(init, payer = wallet, space = 8 + Partner::INIT_SPACE, seeds = [b"partner", mint.key().as_ref(), wallet.key().as_ref()], bump)]
    pub partner: Account<'info, Partner>,
    pub system_program: Program<'info, System>,
}

/// Become a partner in a token. Works for every token on Solana.
pub fn join(ctx: Context<Join>) -> Result<()> {
    ctx.accounts.partner.set_inner(Partner {
        mint: ctx.accounts.mint.key(),
        wallet: ctx.accounts.wallet.key(),
        pool_due: 0,
        link_due: 0,
        taken: 0,
        fees: 0,
        volume: 0,
        trades: 0,
        since: Clock::get()?.unix_timestamp,
        bump: ctx.bumps.partner,
    });
    Ok(())
}

/// The accounts of a trade in a token's own pool, on the curve or in the full pool.
#[derive(Accounts)]
pub struct Trade<'info> {
    pub trader: Signer<'info>,
    #[account(mut, seeds = [b"token", token.mint.as_ref()], bump = token.bump)]
    pub token: Box<Account<'info, Token>>,
    #[account(mut, seeds = [b"partner", token.mint.as_ref(), partner.wallet.as_ref()], bump = partner.bump)]
    pub partner: Option<Box<Account<'info, Partner>>>,
    #[account(mut, address = get_associated_token_address(&token.key(), &WSOL) @ Fault::WrongAccount)]
    pub vault: Box<Account<'info, TokenAccount>>,
    /// CHECK: Read with its owner, type and content checked.
    #[account(mut)]
    pub pool: UncheckedAccount<'info>,
    #[account(mut, token::mint = token.mint)]
    pub trader_tokens: Box<Account<'info, TokenAccount>>,
    /// Never the token's own fee account: what a sale brings must not look like a fee.
    #[account(mut, token::mint = WSOL, constraint = trader_sol.key() != vault.key() @ Fault::WrongAccount)]
    pub trader_sol: Box<Account<'info, TokenAccount>>,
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
    /// CHECK: The curve's settings on the curve, the project's position in the full pool.
    pub extra: UncheckedAccount<'info>,
    /// CHECK: Only for the full pool: proves who owns the position.
    pub position_nft: Option<UncheckedAccount<'info>>,
}

impl<'info> Trade<'info> {
    fn swap(&self, buy: bool, amount: u64, least: u64, part: bool) -> Result<()> {
        let (from, to) = if buy { (&self.trader_sol, &self.trader_tokens) } else { (&self.trader_tokens, &self.trader_sol) };
        let mut accounts = vec![(self.authority.to_account_info(), false, false)];
        if self.program.key() == curve::ID {
            accounts.push((self.extra.to_account_info(), false, false));
        }
        accounts.extend([
            (self.pool.to_account_info(), true, false),
            (from.to_account_info(), true, false),
            (to.to_account_info(), true, false),
            (self.base_vault.to_account_info(), true, false),
            (self.quote_vault.to_account_info(), true, false),
            (self.mint.to_account_info(), false, false),
            (self.wsol.to_account_info(), false, false),
            (self.trader.to_account_info(), false, true),
            (self.token_program.to_account_info(), false, false),
            (self.token_program.to_account_info(), false, false),
            // Meteora pays a small rebate to whoever sent the trade. It goes to the vault and from there to the partner.
            (self.vault.to_account_info(), true, false),
            (self.events.to_account_info(), false, false),
            (self.program.to_account_info(), false, false),
        ]);
        meteora::call(self.program.key(), meteora::swap_data(amount, least, part as u8), &accounts, &[])
    }

    /// Reads the project's part and all fees so far.
    fn curve_state(&self) -> Result<(u64, u64)> {
        let p = curve::read(&self.pool)?;
        require!(p.mint == self.token.mint && p.creator == self.token.key(), Fault::WrongAccount);
        Ok((p.project_fee, p.all_fees))
    }

    /// Liquidity of the position whose fees belong to the project.
    fn project_liquidity(&self) -> Result<u128> {
        let position = full::position(&self.extra)?;
        let nft = self.position_nft.as_ref().ok_or(Fault::WrongAccount)?;
        require_keys_eq!(position.pool, self.pool.key(), Fault::WrongAccount);
        require!(holds(nft, &position.nft, &crate::fees_address()), Fault::WrongAccount);
        Ok(position.liquidity)
    }
}

/// Is this a token account of `owner` with the one and only token of `mint` in it?
pub fn holds(account: &AccountInfo, mint: &Pubkey, owner: &Pubkey) -> bool {
    let Ok(data) = account.try_borrow_data() else { return false };
    (*account.owner == anchor_spl::token_2022::ID || *account.owner == anchor_spl::token::ID)
        && data.len() >= 165
        && data[..32] == mint.to_bytes()
        && data[32..64] == owner.to_bytes()
        && data[64..72] == 1u64.to_le_bytes()
        && (data.len() == 165 || data[165] == 2)
}

pub fn share(amount: u64, bps: u64) -> u64 {
    (amount as u128 * bps as u128 / 10_000) as u64
}

pub fn trade(ctx: Context<Trade>, buy: bool, amount: u64, least: u64, part: bool) -> Result<()> {
    require!(amount > 0, Fault::Zero);
    let a = ctx.accounts;
    let on_curve = a.program.key() == curve::ID;
    require!(on_curve || a.program.key() == full::ID, Fault::WrongAccount);
    let (vault, tokens, sol) = (a.vault.amount, a.trader_tokens.amount, a.trader_sol.amount);

    // The program never works out a fee itself. It reads what the pool booked before and after.
    let (project, fees) = if on_curve {
        let before = a.curve_state()?;
        a.swap(buy, amount, least, part)?;
        let after = a.curve_state()?;
        (after.0.saturating_sub(before.0), after.1.saturating_sub(before.1))
    } else {
        let liquidity = if a.partner.is_some() { a.project_liquidity()? } else { 0 };
        let before = full::find(&a.pool, &a.token.mint)?;
        a.swap(buy, amount, least, part)?;
        let after = full::read(&a.pool)?;
        (full::earned(before.per_unit, after.per_unit, liquidity).unwrap_or(0), after.all_fees.saturating_sub(before.all_fees))
    };
    a.vault.reload()?;
    a.trader_tokens.reload()?;
    a.trader_sol.reload()?;
    let rebate = a.vault.amount.saturating_sub(vault);
    let fee = fees.checked_add(rebate).ok_or(Fault::TooLarge)?;
    let lamports = a.trader_sol.amount.abs_diff(sol);

    let mut earned = 0;
    let mut who = Pubkey::default();
    if let Some(p) = a.partner.as_mut().filter(|p| p.wallet != a.trader.key()) {
        earned = share(project, POOL_SHARE_BPS).checked_add(rebate).ok_or(Fault::TooLarge)?;
        who = p.wallet;
        p.pool_due = p.pool_due.checked_add(earned).ok_or(Fault::TooLarge)?;
        p.fees = p.fees.checked_add(fee).ok_or(Fault::TooLarge)?;
        p.volume = p.volume.checked_add(lamports).ok_or(Fault::TooLarge)?;
        p.trades = p.trades.saturating_add(1);
        a.token.partners_due = a.token.partners_due.checked_add(earned).ok_or(Fault::TooLarge)?;
    }
    emit!(Traded {
        mint: a.token.mint,
        trader: a.trader.key(),
        partner: who,
        buy,
        lamports,
        tokens: a.trader_tokens.amount.abs_diff(tokens),
        fee,
        earned,
    });
    Ok(())
}

#[derive(Accounts)]
pub struct LinkFee<'info> {
    #[account(mut)]
    pub trader: Signer<'info>,
    /// Collects the project's part. An account that always exists, so a trade can never fail because a wallet is empty.
    #[account(mut, seeds = [b"settings"], bump = settings.bump)]
    pub settings: Account<'info, Settings>,
    #[account(mut, seeds = [b"partner", partner.mint.as_ref(), partner.wallet.as_ref()], bump = partner.bump)]
    pub partner: Option<Account<'info, Partner>>,
    pub system_program: Program<'info, System>,
}

/// The Onefold fee for a trade in a token from elsewhere. It sits next to the swap in the same transaction,
/// as a fixed amount that the trader sees before signing.
pub fn link_fee<'info>(ctx: Context<'info, LinkFee<'info>>, mint: Pubkey, traded: u64) -> Result<()> {
    let a = ctx.accounts;
    let fee = share(traded, LINK_FEE_BPS);
    require!(fee > 0, Fault::Zero);
    let mut earned = 0;
    let mut who = Pubkey::default();
    let pay = |to: AccountInfo<'info>, amount: u64| {
        system_program::transfer(
            CpiContext::new(system_program::ID, system_program::Transfer { from: a.trader.to_account_info(), to }),
            amount,
        )
    };
    if let Some(p) = a.partner.as_mut() {
        require_keys_eq!(p.mint, mint, Fault::WrongAccount);
        if p.wallet != a.trader.key() {
            earned = share(fee, LINK_SHARE_BPS);
            who = p.wallet;
            pay(p.to_account_info(), earned)?;
            p.link_due = p.link_due.checked_add(earned).ok_or(Fault::TooLarge)?;
            p.fees = p.fees.checked_add(fee).ok_or(Fault::TooLarge)?;
            p.volume = p.volume.checked_add(traded).ok_or(Fault::TooLarge)?;
            p.trades = p.trades.saturating_add(1);
        }
    }
    pay(a.settings.to_account_info(), fee - earned)?;
    emit!(LinkFeePaid { mint, trader: a.trader.key(), partner: who, fee, earned });
    Ok(())
}

#[derive(Accounts)]
pub struct Sweep<'info> {
    #[account(mut, seeds = [b"settings"], bump = settings.bump)]
    pub settings: Account<'info, Settings>,
    /// CHECK: Receives the project's part.
    #[account(mut, address = settings.treasury @ Fault::WrongAccount)]
    pub treasury: UncheckedAccount<'info>,
}

/// Moves the project's part of the link fees to the treasury. Anybody can call it, the money can only go there.
pub fn sweep(ctx: Context<Sweep>) -> Result<()> {
    let from = ctx.accounts.settings.to_account_info();
    let extra = from.lamports().saturating_sub(Rent::get()?.minimum_balance(from.data_len()));
    require!(extra > 0, Fault::Nothing);
    ctx.accounts.settings.sub_lamports(extra)?;
    ctx.accounts.treasury.add_lamports(extra)?;
    Ok(())
}
