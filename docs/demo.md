# Synthetic recovery walkthrough

Use fictional data only. Keep AI disabled. All users, organizations and reports in this exercise are synthetic.

## Automated replay

After local setup, run `npm run db:test` followed by `npm run demo`. The [integration fixture](../apps/api/tests/integration/incidents.test.ts) creates test accounts and memberships, then uses the submission service, worker and authenticated routes for business actions. It uses random slugs and disposable passwords. It never inserts precomputed incidents or dashboard counts.

A retry should return the original ticket. A new report by the first reporter adds a ticket without increasing the distinct count. Three reporters produce four linked complaints. South, billing, uncertain and other-tenant reports stay outside the group. Two concurrent confirmations produce one success and one conflict. Eight recipients get one initial notice each. Investigation, a public update and resolution bring the total to 32. One customer confirms and another reopens. The full suite also tests assignment races and foreign resource access.

## Interactive demo

On a fresh, private development database only, set `NODE_ENV=development`, `DEMO_SEED=true` and a disposable `DEMO_PASSWORD` of 12 or more characters and at most 72 UTF-8 bytes. Run `npm run db:seed`. Disable the seed flag and remove the password from the environment. Retain the password in a private password manager. Existing synthetic organizations are skipped and their passwords stay unchanged.

- ConnectNet uses slug `connectnet`. Sign in as `manager@connectnet.example` or use customer addresses `n1@connectnet.example` through `n8@connectnet.example`. There are eight active North memberships, one inactive North membership and four South memberships.
- UrbanLiving uses slug `urbanliving` and has three Tower B water memberships. For example, use `manager@urbanliving.example` to check that the other workspace stays separate.
- Each tenant also has admin, agent1 and agent2 accounts at its own example domain. Use separate browser profiles or sign out between accounts. These shared fixture passwords are for isolated local use only.

1. On a quiet fixture with no active matching incident, submit one report each from n1, n2 and n3 within 30 minutes. Use subjects “Internet stopped working”, “No internet at home” and “I cannot connect to the internet”. Use “This started early this morning.” as the description.
2. Check that the complaint pages show local classification. As manager open Incidents, inspect the evidence and confirm with a private reason and a safe public update.
3. As n4 open notifications. Check that a notice arrived without creating a complaint. Check the manager's audience and compare the snapshot with the reporter count.
4. As manager start investigation, publish a progress note and resolve the incident. Refresh the reporters' pages. Confirm as n1 and reopen as n2 with a reason.
5. Inspect Dashboard and Audit. Compare the incident resolution with the individual recovery events. Interactive actions persist. Use the automated replay for repeatable isolated counts.
