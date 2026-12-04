-- Migration 001: Reset player saves for the wide-scattered starter planet layout
-- Clears legacy cramped factory saves so each account regenerates a fresh wide map
-- on next load while preserving user accounts (`users`) and login sessions (`sessions`).

DELETE FROM user_saves;
