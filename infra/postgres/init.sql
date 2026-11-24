-- Runs once on a fresh Postgres volume.
-- Tests use a dedicated database so they can never touch development data.
CREATE DATABASE scheduler_test;
