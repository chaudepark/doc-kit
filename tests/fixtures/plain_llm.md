# Migrating the Customer Portal Login to SSO

This document describes how we will move the customer portal from its own username and password login to single sign-on through the company identity provider. It covers the motivation, the plan, the risks and the rollout schedule.

## Background

The customer portal has used its own session-based login since 2019. Every B2B customer account has a separate password, and support handles about forty password reset requests per week. Security review flagged the lack of SSO and the weak password rules as the two main findings of this year's audit, and the audit deadline is the end of February.

Moving to SSO lets customers sign in with the account their company already manages. It also lets us remove the password storage code, which is the part of the portal with the most security fixes over the last two years.

## Plan

We will add an SSO login button next to the existing form, run both logins side by side for four weeks, and then switch the old form off. During the side-by-side period, every new sign-in through SSO links the customer's existing portal account to their company identity, so no data moves and no account is recreated.

The permission model changes at the same time. Today permissions are stored per user in the portal database. After the migration, RBAC roles come from the identity provider as group claims, and the portal maps each group to one of three roles: viewer, editor and admin. The mapping table is reviewed by the account managers before the switch, because a wrong mapping would give a customer too much or too little access.

The token settings follow the identity provider's defaults, except for two values. Access tokens live for ten minutes instead of an hour, so a removed user loses access quickly, and the portal checks the token signature against the provider's published keys, which it caches for one day and refreshes when an unknown key appears. The login callback accepts only the portal's own redirect address, and every sign-in is written to the audit log with the customer, the time and the role that was granted.

## Testing

The CI pipeline gets a new stage that runs the E2E login tests against a staging tenant of the identity provider. The E2E tests cover the first sign-in, account linking, role mapping for each of the three roles, sign-out, and the error page shown when the identity provider is down. CI blocks the release when any of these tests fail.

We will also run a manual test with three pilot customers who agreed to try the new login in the first week. Their feedback decides whether the side-by-side period starts on time.

## Risks

- Customers whose company has no identity provider cannot use SSO. About twelve percent of accounts are in this group. They keep a password login, with stronger rules and mandatory two-factor authentication, until they connect a provider or the account is closed.
- The group claims can be missing when a user belongs to many groups, because the identity provider then leaves them out of the token and expects the application to ask for them separately. The portal must handle this case, or those users would sign in with no role at all and see an empty page, which support would then have to explain one ticket at a time.
- If the identity provider has an outage, nobody can sign in. We will keep a break-glass admin account with a password, stored in the vault and tested every month.

## Rollout

The rollout has four steps over six weeks. In week one the pilot customers get the SSO button. In weeks two to five all customers see both options, and the portal shows a banner asking them to connect their company account. In week six the password form is switched off for every account that has connected SSO, and the remaining accounts get the stronger password rules.

Each step has a rollback: the SSO button and the banner are behind feature flags, and switching off the password form only hides it, so it can be shown again within minutes. The database changes are additive, so no step needs a data migration to roll back.

## Support

Support gets a short guide before week one. It explains how a customer connects their company account, what to do when the role is wrong, and how to tell an outage of the identity provider from a problem in the portal. With RBAC roles coming from the customer's own groups, most access questions go to the customer's administrator instead of our support team.

## Open questions

The team still has to decide who owns the group-to-role mapping after the launch, how long the break-glass account keeps its password, and whether the B2B contract terms need to mention the new login. These questions go to the steering meeting next Tuesday.
