# Launch checklist

Things only the repository owner can do: accounts, money, secrets and settings.
The code side (workflows, packaging config) is already in place. Each item says
exactly what to do and what name the workflows expect.

Secrets go to **Settings → Secrets and variables → Actions → New repository
secret**. Variables go to the **Variables** tab of the same page.

## 1. Before the repository goes public

- [ ] **Scan for secrets in the whole history**, not just the current tree:

  ```sh
  brew install gitleaks
  gitleaks git --verbose .            # every commit
  ```

  If something real turns up, revoke it first, then rewrite history
  (`git filter-repo`) before publishing. A revoked secret in history is harmless;
  a live one is not.

- [ ] **Search for anything company- or person-specific**: internal host names,
      ticket ids, customer names, real names, e-mail addresses.

  ```sh
  git log -p | grep -inE 'internal|corp|@[a-z0-9-]+\.(com|io)' | less
  ```

- [ ] **Personal first names in history.** An early version of
      `packages/templates/src/index.test.ts` listed a few first names in a deny
      list (removed since). If you want them gone from history too, rewrite it
      with `git filter-repo` before publishing, or start the public repo from a
      fresh squashed commit.

- [ ] **Check commit author e-mails.** `git log --format='%an <%ae>' | sort -u`.
      To hide a personal address in future commits, use the GitHub `noreply` address
      (GitHub → Settings → Emails → "Keep my email addresses private").
- [x] **`STATUS.md`** (a Turkish note for the owner) and the internal UX review
      are deleted.
- [ ] **Decide on the CLI's own traffic.** During runs the `claude` CLI also
      connected to a Google Cloud host besides Anthropic (most likely its own
      telemetry). Cronbird sends none itself. Decide whether runs should set
      `CLAUDE_CODE_DISABLE_NONESSENTIAL_TRAFFIC=1` for the CLI it starts, and say so
      in `docs/providers.md` either way.
- [ ] **Make it public:** Settings → General → Danger Zone → Change visibility.

## 2. Repository settings

- [ ] **Private vulnerability reporting** (SECURITY.md points to it): Settings →
      Security → Code security → Private vulnerability reporting → Enable.
- [ ] **Dependabot alerts and security updates**: same page, enable both.
      (Version updates are configured in `.github/dependabot.yml`.)
- [ ] **Secret scanning and push protection**: same page, enable both (free for
      public repositories).
- [ ] **Branch protection for `main`**: Settings → Rules → Rulesets → New branch
      ruleset:
  - Target: default branch.
  - Require a pull request before merging.
  - Require status checks: all three `Lint, typecheck, test, build (...)` jobs
    and `Package smoke test (linux, unpacked)`.
  - Block force pushes. Restrict deletions.
- [ ] **Tag protection**: a second ruleset targeting tags `v*`, restricted to
      maintainers, so only they can trigger a release.
- [ ] **Actions permissions**: Settings → Actions → General → Workflow
      permissions → "Read repository contents". The release workflow asks for
      `contents: write` itself.

## 3. macOS signing and notarization

Without these, macOS builds are unsigned: Gatekeeper blocks them on first open
and auto-update cannot verify them.

- [ ] Join the [Apple Developer Program](https://developer.apple.com/programs/)
      (yearly fee). An individual account is fine.
- [ ] Create a **Developer ID Application** certificate (Xcode → Settings →
      Accounts → Manage Certificates, or developer.apple.com → Certificates). Export
      it from Keychain Access as a `.p12` with a password.
- [ ] Add secrets:
  - `MAC_CERTIFICATE_P12_BASE64`: `base64 -i cert.p12 | pbcopy`
  - `MAC_CERTIFICATE_PASSWORD`: the export password
- [ ] For notarization, create an **App Store Connect API key** (App Store
      Connect → Users and Access → Integrations → App Store Connect API → Team Keys,
      role "Developer"). Download the `.p8` once. Add secrets:
  - `APPLE_API_KEY_P8`: the contents of the `.p8` file
  - `APPLE_API_KEY_ID`: the key id
  - `APPLE_API_ISSUER`: the issuer id shown above the keys list

  Alternative (less recommended): `APPLE_ID`, `APPLE_APP_SPECIFIC_PASSWORD`
  (from [account.apple.com](https://account.apple.com) → App-Specific Passwords)
  and `APPLE_TEAM_ID`. The API key wins if both are set.

## 4. Windows signing

Without it, Windows builds are unsigned and SmartScreen warns on install.
Choose one:

- [ ] **Azure Trusted Signing** (usually cheapest; requires identity validation
      for an individual or organization in supported regions):
  1. Create a Trusted Signing account and a certificate profile in Azure.
  2. Create an app registration (service principal) with the "Trusted Signing
     Certificate Profile Signer" role on the account.
  3. Secrets: `AZURE_TENANT_ID`, `AZURE_CLIENT_ID`, `AZURE_CLIENT_SECRET`.
  4. Variables: `AZURE_SIGNING_ENDPOINT` (e.g. `https://weu.codesigning.azure.net`),
     `AZURE_SIGNING_ACCOUNT`, `AZURE_SIGNING_PROFILE`, `AZURE_SIGNING_PUBLISHER`
     (the certificate's subject CN, exactly).
- [ ] **Or a code-signing certificate** as a `.pfx` file (OV certificates on
      hardware tokens cannot be exported and do not work this way):
  - `WIN_CERTIFICATE_PFX_BASE64`: `base64 -i cert.pfx`
  - `WIN_CERTIFICATE_PASSWORD`

If both are configured, the `.pfx` is used.

## 4b. GitHub OAuth App (for "Sign in with GitHub")

- [x] Create an **OAuth App** named **Cronbird** under the project's account or
      organization: Settings → Developer settings → OAuth Apps → New OAuth App.
      Homepage: the project site or repository. Callback URL: the homepage (the
      device flow does not use it). Leave **Expire user access tokens** unticked:
      refreshing an expiring token needs a client secret, which Cronbird does not have.
- [x] On the app's page, tick **Enable Device Flow** and save. Do not create a
      client secret; Cronbird does not use one.
- [x] Put the **Client ID** in `GITHUB_OAUTH_CLIENT_ID` in
      `apps/desktop/src/main/github-oauth.ts` (or set `CRONBIRD_GITHUB_CLIENT_ID`
      in the release build). Until then "Sign in with GitHub" stays hidden.
- [ ] Try it: Integrations → Add → GitHub → Sign in with GitHub, enter the code,
      approve, and check that tools are listed. See
      [ADR 10](adr/0010-github-sign-in.md).

## 4c. Google OAuth client (for one-click "Sign in with Google" to Gmail)

Until this is done, Gmail works only with a client each user creates in their
own Google Cloud project ([docs/integrations/gmail.md](integrations/gmail.md)).
See [ADR 16](adr/0016-built-in-google-client.md).

- [ ] In the [Google Cloud console](https://console.cloud.google.com/), create a
      project for Cronbird (under the project's own account, not a personal or
      work one).
- [ ] **APIs & Services > Library**: enable **Gmail API** and **Gmail MCP API**.
- [ ] **Google Auth Platform > Branding**: app name **Cronbird**, support e-mail,
      homepage, privacy policy and terms links, and the authorized domain of the
      project site. **Audience**: **External**.
- [ ] **Data Access**: add only `https://www.googleapis.com/auth/gmail.readonly`
      and `https://www.googleapis.com/auth/gmail.compose`.
- [ ] **Clients > Create client**: type **Desktop app**, name "Cronbird desktop",
      tick **Use this client for an AI-powered agent**. Copy the client ID and
      secret. A Desktop-app secret is not confidential (Google's own docs for
      installed apps), so it may ship in the app.
- [ ] Set them for the release build: repository variable
      `CRONBIRD_GOOGLE_CLIENT_ID` and secret `CRONBIRD_GOOGLE_CLIENT_SECRET`
      (the release workflow passes both to the build), or commit them in
      `apps/desktop/src/main/google-oauth.ts`. Picking Gmail then shows one
      "Sign in with Google" button; "Use my own Google client" stays available.
- [ ] **While the app is in "Testing"**: at most 100 test users, each added by
      hand under **Audience > Test users**, and their refresh tokens expire after
      7 days (Cronbird then shows "Sign in again"). Fine for a beta.
- [ ] **Before public use**: `gmail.readonly` and `gmail.compose` are
      _restricted_ scopes. Publishing the app needs Google's OAuth verification,
      including a yearly third-party security assessment (CASA), a demo video of
      the consent flow and a privacy policy that covers Gmail data. Submit under
      **Google Auth Platform > Verification Center**. Until it passes, keep the
      app in Testing (or leave the values empty).
- [ ] Try it: Apps > Connect an app > Gmail > Sign in with Google, approve, turn
      on the read tools and run a digest; approve a reply and check it was sent.

## 5. First release

- [ ] Rename `## [Unreleased]` in `CHANGELOG.md` to `## [0.1.0] - YYYY-MM-DD`, add
      a new empty Unreleased section, commit.
- [ ] Tag and push: `git tag v0.1.0 && git push origin v0.1.0`. The version in the
      app comes from the tag.
- [ ] Wait for the **Release** workflow. It creates a draft release with the
      installers, `latest*.yml` update files, the SBOM and the changelog section.
- [ ] Download and try each installer, then **publish** the draft. Auto-update
      only sees published releases. In Settings → About, the data folder should be
      `~/Library/Application Support/Cronbird` (`%APPDATA%\Cronbird`,
      `~/.config/Cronbird`). A build installed before 12 December 2026 kept its data
      in `@cronbird/desktop` (shared with `pnpm dev`); reconnect your apps in the
      installed one.

## 6. Homebrew tap

- [ ] Create a public repository `homebrew-tap` under the same owner.
- [ ] Follow [`packaging/homebrew/README.md`](../packaging/homebrew/README.md) for
      each release (only for notarized builds).

## 7. Domain and website

- [ ] Buy `cronbird.app` and/or `cronbird.dev` (both were free on 2026-12-08).
      `.app` and `.dev` are HTTPS-only, which suits GitHub Pages.
- [ ] Turn on GitHub Pages: Settings → Pages → Source: "Deploy from a branch",
      `main`, `/docs` (or a separate `gh-pages` branch for a landing page).
- [ ] Custom domain: add it in Settings → Pages, then at the registrar create
      `A` records for the apex to `185.199.108.153`, `185.199.109.153`,
      `185.199.110.153`, `185.199.111.153` (and `AAAA` records if you want IPv6), and
      a `CNAME` for `www` to `<owner>.github.io`. Tick "Enforce HTTPS" once the
      certificate is issued.
- [ ] Verify the domain for the account (Settings → Pages → Verified domains) so
      nobody else can claim it on GitHub Pages.
- [ ] Keep the site static: no analytics, no trackers, no third-party fonts
      loaded at run time (ADR 0005).

## 8. Optional: reserve the npm name

Nothing is published to npm, but the name `cronbird` can be reserved to avoid
confusion:

- [ ] `npm login`, then publish a placeholder from an empty folder with a
      `package.json` (`"name": "cronbird"`, `"version": "0.0.0"`, a README that
      points to the repository). Or create an npm organization `cronbird` to hold
      `@cronbird/*`.

## 8b. Slack Marketplace app

- [ ] **Submit a Cronbird Slack app to the Slack Marketplace** for one-click
      Slack for all providers. Slack's MCP server only accepts Marketplace apps
      and apps internal to a workspace, so today Slack is one click only for
      Claude Code users (ADR 18); everyone else creates their own internal app
      ([setup](integrations/slack.md)). Listing is free; Slack's review takes
      weeks.

## 9. After launch

- [ ] Watch the Security tab for private reports; SECURITY.md promises an
      answer within a week.
- [ ] Rotate signing secrets if a maintainer leaves or a secret leaks.
