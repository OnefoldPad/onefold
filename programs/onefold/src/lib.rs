//! Onefold: one idea is one token.
//!
//! - `launch.rs` the register of ideas, a launch, a new name
//! - `trade.rs`  trades in a token's own pool, partners, the fee of a partner link
//! - `earn.rs`   collecting fees and taking them out
//! - `lead.rs`   a new lead for a quiet token
//! - `group.rs`  holders of a copy swap into the first token together
//! - `check.rs`  what the engine signs and how it is verified
//!
//! Nothing here lets the project move, stop or redirect anybody's tokens or earnings.
use anchor_lang::prelude::*;

pub mod check;
pub mod earn;
pub mod error;
pub mod group;
pub mod launch;
pub mod lead;
pub mod meteora;
pub mod settings;
pub mod state;
pub mod trade;

/// The numbers from config/rules.json.
pub mod rules {
    include!(concat!(env!("OUT_DIR"), "/rules.rs"));
    #[cfg(not(feature = "short-days"))]
    pub const DAY: i64 = 86_400;
    #[cfg(feature = "short-days")]
    pub const DAY: i64 = 4;
}

use check::Checked;
use earn::*;
use group::*;
use launch::*;
use lead::*;
use settings::*;
use trade::*;

declare_id!("DkeSgFZ7ZhAc8z8szQBaDb4tFRC5YucaYj9e2EPnBnuW");

/// The address that collects the project's side of the fees in every pool.
pub fn fees_address() -> Pubkey {
    Pubkey::find_program_address(&[b"fees"], &ID).0
}

#[program]
pub mod onefold {
    use super::*;

    pub fn setup(ctx: Context<Setup>, treasury: Pubkey, checker: Pubkey, curve: Pubkey) -> Result<()> {
        settings::setup(ctx, treasury, checker, curve)
    }
    pub fn change_settings(ctx: Context<Change>, treasury: Pubkey, checker: Pubkey, curve: Pubkey, next_admin: Pubkey) -> Result<()> {
        settings::change(ctx, treasury, checker, curve, next_admin)
    }
    pub fn accept_admin(ctx: Context<Change>) -> Result<()> {
        settings::accept(ctx)
    }

    pub fn launch(ctx: Context<Launch>, name: String, ticker: String, uri: String, checked: Checked) -> Result<()> {
        launch::launch(ctx, name, ticker, uri, checked)
    }
    pub fn rename(ctx: Context<Rename>, name: String, ticker: String, uri: String, checked: Checked) -> Result<()> {
        launch::rename(ctx, name, ticker, uri, checked)
    }

    pub fn join(ctx: Context<Join>) -> Result<()> {
        trade::join(ctx)
    }
    pub fn trade(ctx: Context<Trade>, buy: bool, amount: u64, least: u64, part: bool) -> Result<()> {
        trade::trade(ctx, buy, amount, least, part)
    }
    pub fn link_fee<'info>(ctx: Context<'info, LinkFee<'info>>, mint: Pubkey, traded: u64) -> Result<()> {
        trade::link_fee(ctx, mint, traded)
    }

    pub fn sweep(ctx: Context<Sweep>) -> Result<()> {
        trade::sweep(ctx)
    }

    pub fn collect_curve(ctx: Context<Collect>) -> Result<()> {
        earn::collect_curve(ctx)
    }
    pub fn collect_surplus(ctx: Context<Collect>) -> Result<()> {
        earn::collect_surplus(ctx)
    }
    pub fn collect_full(ctx: Context<Collect>) -> Result<()> {
        earn::collect_full(ctx)
    }
    pub fn take_lead(ctx: Context<Take>) -> Result<()> {
        earn::take_lead(ctx)
    }
    pub fn take_partner(ctx: Context<Take>) -> Result<()> {
        earn::take_partner(ctx)
    }
    pub fn take_project(ctx: Context<Take>) -> Result<()> {
        earn::take_project(ctx)
    }
    pub fn take_link(ctx: Context<TakeLink>) -> Result<()> {
        earn::take_link(ctx)
    }
    pub fn burn_rest(ctx: Context<BurnRest>) -> Result<()> {
        earn::burn_rest(ctx)
    }

    pub fn still_here(ctx: Context<StillHere>) -> Result<()> {
        lead::still_here(ctx)
    }
    pub fn apply(ctx: Context<Apply>, plan: String) -> Result<()> {
        lead::apply(ctx, plan)
    }
    pub fn vote(ctx: Context<CastVote>, yes: bool, amount: u64) -> Result<()> {
        lead::vote(ctx, yes, amount)
    }
    pub fn take_back(ctx: Context<TakeBack>) -> Result<()> {
        lead::take_back(ctx)
    }
    pub fn count(ctx: Context<Count>) -> Result<()> {
        lead::count(ctx)
    }
    pub fn hand_over(ctx: Context<HandOver>) -> Result<()> {
        lead::hand_over(ctx)
    }
    pub fn close_application(ctx: Context<CloseApplication>) -> Result<()> {
        lead::close_application(ctx)
    }

    pub fn open_group(ctx: Context<OpenGroup>, number: u64, floor: u64, cap: u64, seconds: i64, expires: i64, at: u8) -> Result<()> {
        group::open_group(ctx, number, floor, cap, seconds, expires, at)
    }
    pub fn join_group(ctx: Context<InGroup>, amount: u64) -> Result<()> {
        group::join_group(ctx, amount)
    }
    pub fn leave_group(ctx: Context<OutOfGroup>) -> Result<()> {
        group::leave_group(ctx)
    }
    pub fn start_run(ctx: Context<StartRun>, least: u64, expires: i64, at: u8) -> Result<()> {
        group::start_run(ctx, least, expires, at)
    }
    pub fn finish_run(ctx: Context<FinishRun>) -> Result<()> {
        group::finish_run(ctx)
    }
    pub fn close_group(ctx: Context<CloseGroup>) -> Result<()> {
        group::close_group(ctx)
    }
}
