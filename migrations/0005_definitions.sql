-- The SMG II 510 definition files (XDF) one account keeps for its own devices.
--
-- Only accounts named in the OWN_DEVICE_ACCOUNTS setting can read or write here
-- (functions/_ownDevices.ts); anyone else gets the answer they would get if this table did not exist.
-- It is a private copy for that person's devices, not a way to hand the files to somebody.
--
-- `revision` only goes up: a device still running an older build must not put its older copy back.
CREATE TABLE IF NOT EXISTS definitions (
    owner        TEXT    NOT NULL,
    part         TEXT    NOT NULL,
    revision     INTEGER NOT NULL,
    sha256       TEXT    NOT NULL,
    stored_at    INTEGER NOT NULL,
    data_gz_b64  TEXT    NOT NULL,
    PRIMARY KEY (owner, part)
);
