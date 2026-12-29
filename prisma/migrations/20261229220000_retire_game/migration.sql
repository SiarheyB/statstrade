-- Retire the simulator without deleting saves or rewriting table contents.
-- PostgreSQL moves indexes and constraints with their tables, including the
-- user foreign keys so that account deletion still removes personal data.
BEGIN;
CREATE SCHEMA IF NOT EXISTS game_archive;
ALTER TABLE IF EXISTS "GamePlayer" SET SCHEMA game_archive;
ALTER TABLE IF EXISTS "GameBotPosition" SET SCHEMA game_archive;
ALTER TABLE IF EXISTS "GameFund" SET SCHEMA game_archive;
ALTER TABLE IF EXISTS "GameListing" SET SCHEMA game_archive;
ALTER TABLE IF EXISTS "GameUserBank" SET SCHEMA game_archive;
ALTER TABLE IF EXISTS "GameFundEntry" SET SCHEMA game_archive;
ALTER TABLE IF EXISTS "GameLoan" SET SCHEMA game_archive;
ALTER TABLE IF EXISTS "GameCloudSave" SET SCHEMA game_archive;
ALTER TABLE IF EXISTS "GameWorldEvent" SET SCHEMA game_archive;
ALTER TABLE IF EXISTS "GameMarket" SET SCHEMA game_archive;
ALTER TABLE IF EXISTS "GameCandle" SET SCHEMA game_archive;
ALTER TABLE IF EXISTS "GameMarketNews" SET SCHEMA game_archive;
ALTER TABLE IF EXISTS "GameChatMessage" SET SCHEMA game_archive;
ALTER TABLE IF EXISTS "GameSeason" SET SCHEMA game_archive;
ALTER TABLE IF EXISTS "GameSeasonResult" SET SCHEMA game_archive;
ALTER TABLE IF EXISTS "GameTournament" SET SCHEMA game_archive;
ALTER TABLE IF EXISTS "GameTournamentEntry" SET SCHEMA game_archive;
ALTER TABLE IF EXISTS "GameSignal" SET SCHEMA game_archive;
ALTER TABLE IF EXISTS "GameSignalSettlement" SET SCHEMA game_archive;
ALTER TABLE IF EXISTS "GameSubscription" SET SCHEMA game_archive;
ALTER TABLE IF EXISTS "GameBank" SET SCHEMA game_archive;
ALTER TABLE IF EXISTS "GameBankLoan" SET SCHEMA game_archive;
ALTER TABLE IF EXISTS "GameRepossessed" SET SCHEMA game_archive;
ALTER TABLE IF EXISTS "GameBankBond" SET SCHEMA game_archive;
ALTER TABLE IF EXISTS "GameBankShare" SET SCHEMA game_archive;
ALTER TABLE IF EXISTS "GameStrategy" SET SCHEMA game_archive;
ALTER TABLE IF EXISTS "GameStrategyPurchase" SET SCHEMA game_archive;
COMMIT;
