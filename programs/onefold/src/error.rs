use anchor_lang::prelude::*;

#[error_code]
pub enum Fault {
    #[msg("Only the project's admin can change settings")]
    NotAdmin,
    #[msg("Only the wallet that leads this token can do this")]
    NotLead,
    #[msg("The check result is missing or was not signed by Onefold")]
    NoCheck,
    #[msg("The check result is too old, please check again")]
    OldCheck,
    #[msg("This idea already has a token")]
    IdeaTaken,
    #[msg("The name, ticker, address or plan is empty or too long")]
    BadText,
    #[msg("This account does not belong to this token")]
    WrongAccount,
    #[msg("The lead has been active in the last days, so this token is not quiet")]
    NotQuiet,
    #[msg("You already lead this token")]
    AlreadyLead,
    #[msg("The lead has come back, so this application has stopped")]
    LeadIsBack,
    #[msg("The vote is over")]
    VoteOver,
    #[msg("The vote is still open")]
    VoteOpen,
    #[msg("The time to count this vote has passed")]
    TooLate,
    #[msg("Too few tokens took part")]
    TooFewVotes,
    #[msg("Most votes said no")]
    VotedNo,
    #[msg("It is too early for this step")]
    TooEarly,
    #[msg("The lead's earnings have to be collected first")]
    CollectFirst,
    #[msg("Some votes are still in here")]
    StillVotes,
    #[msg("You already voted the other way, take your tokens back first")]
    OtherSide,
    #[msg("There is nothing to take out")]
    Nothing,
    #[msg("The amount must be more than zero")]
    Zero,
    #[msg("This group is not open")]
    GroupClosed,
    #[msg("This group is full")]
    GroupFull,
    #[msg("The price is worse than the group's lowest price")]
    BadPrice,
    #[msg("The swap has to be finished in the same transaction")]
    NoFinish,
    #[msg("This kind of token cannot be moved in a group")]
    OddToken,
    #[msg("Some people still have tokens in here")]
    StillPeople,
    #[msg("The number is too large")]
    TooLarge,
}
