-- Privilege template, reviewed and run by the database owner after migration.
-- Provision robustotp_runtime separately in the database console/secret manager.
-- Do not place a role password into this file or use the owner URL at runtime.
-- Adjust public to the dedicated schema you actually deployed.
GRANT USAGE ON SCHEMA public TO robustotp_runtime;
GRANT SELECT, INSERT, UPDATE, DELETE ON TABLE
  public.robustotp_challenges,
  public.robustotp_grants,
  public.robustotp_buckets,
  public.robustotp_captchas,
  public.robustotp_audit TO robustotp_runtime;
-- No DDL, legacy User/OtpCode privileges, or ownership is needed by v3.
-- Review inherited role memberships and existing grants separately.
