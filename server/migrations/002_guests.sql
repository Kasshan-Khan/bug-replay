-- Visitors of the public demo get an account without an email address, which is deleted after a day.
alter table users add column expires_at timestamptz;
alter table users alter column email drop not null;
alter table users alter column password_hash drop not null;
alter table users add constraint only_guests_are_anonymous
  check (expires_at is not null or (email is not null and password_hash is not null));
create index users_expiry on users (expires_at) where expires_at is not null;
