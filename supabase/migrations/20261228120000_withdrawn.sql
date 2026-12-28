-- A candidate who no longer wants to continue. "rejected" stays for people we turned down.
alter table applications drop constraint applications_status_check;
alter table applications add constraint applications_status_check check (status in (
  'applied', 'screened', 'shortlisted', 'in_interview',
  'offer', 'offer_signed', 'onboarded', 'rejected', 'withdrawn'));
