-- What the professor wants an answer to a bank question to show. Optional; given to the
-- follow-up decision with its question. Written from the create-exam wizard.
ALTER TABLE questions ADD COLUMN IF NOT EXISTS key_points TEXT;
DO $$ BEGIN
    ALTER TABLE questions ADD CONSTRAINT questions_key_points_length CHECK (key_points IS NULL OR char_length(key_points) <= 2000);
EXCEPTION WHEN duplicate_object THEN NULL;
END $$;
