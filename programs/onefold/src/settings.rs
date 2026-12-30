use anchor_lang::prelude::*;

use crate::{error::Fault, program::Onefold, rules::DAY, state::Settings};

#[derive(Accounts)]
pub struct Setup<'info> {
    #[account(mut)]
    pub admin: Signer<'info>,
    #[account(init, payer = admin, space = 8 + Settings::INIT_SPACE, seeds = [b"settings"], bump)]
    pub settings: Account<'info, Settings>,
    /// Only the key that can update the program may set it up, so nobody can be faster.
    #[account(constraint = program.programdata_address()? == Some(program_data.key()) @ Fault::NotAdmin)]
    pub program: Program<'info, Onefold>,
    #[account(constraint = program_data.upgrade_authority_address == Some(admin.key()) @ Fault::NotAdmin)]
    pub program_data: Account<'info, ProgramData>,
    pub system_program: Program<'info, System>,
}

#[derive(Accounts)]
pub struct Change<'info> {
    #[account(mut, seeds = [b"settings"], bump = settings.bump)]
    pub settings: Account<'info, Settings>,
    pub signer: Signer<'info>,
}

pub fn setup(ctx: Context<Setup>, treasury: Pubkey, checker: Pubkey, curve: Pubkey) -> Result<()> {
    ctx.accounts.settings.set_inner(Settings {
        admin: ctx.accounts.admin.key(),
        next_admin: Pubkey::default(),
        treasury,
        checker,
        curve,
        day: DAY,
        bump: ctx.bumps.settings,
    });
    Ok(())
}

/// The admin can change where the project's own part goes, who signs checks, and the curve for new launches. Nothing else.
pub fn change(ctx: Context<Change>, treasury: Pubkey, checker: Pubkey, curve: Pubkey, next_admin: Pubkey) -> Result<()> {
    let s = &mut ctx.accounts.settings;
    require_keys_eq!(ctx.accounts.signer.key(), s.admin, Fault::NotAdmin);
    s.treasury = treasury;
    s.checker = checker;
    s.curve = curve;
    s.next_admin = next_admin;
    Ok(())
}

/// The next admin has to accept, so a typing mistake cannot lock the settings.
pub fn accept(ctx: Context<Change>) -> Result<()> {
    let s = &mut ctx.accounts.settings;
    require_keys_eq!(ctx.accounts.signer.key(), s.next_admin, Fault::NotAdmin);
    s.admin = s.next_admin;
    s.next_admin = Pubkey::default();
    Ok(())
}
