# Homebrew cask

`cronbird.rb.template` is the cask for a Homebrew tap. Homebrew installs the
signed and notarized DMG from the GitHub release. Only publish the cask for a
notarized release: Homebrew refuses to open unsigned apps without extra steps.

## One-time setup

1. Create a public repository named `homebrew-tap` under the same owner as
   Cronbird (for example `EsraMulkpinar/homebrew-tap`).
2. Add a `Casks/` folder to it.

Users then install with:

```sh
brew install --cask EsraMulkpinar/tap/cronbird
```

## For each release

1. Publish the GitHub release (the release workflow leaves it as a draft).
2. Get the checksums of the two DMGs:

   ```sh
   v=1.2.3
   for arch in arm64 x64; do
     curl -sL "https://github.com/EsraMulkpinar/cronbird/releases/download/v$v/Cronbird-$v-mac-$arch.dmg" | shasum -a 256
   done
   ```

3. Copy the template to `Casks/cronbird.rb` in the tap, replace `{{VERSION}}`,
   `{{SHA256_ARM64}}` and `{{SHA256_X64}}`, and check it:

   ```sh
   brew audit --cask --online EsraMulkpinar/tap/cronbird
   brew install --cask EsraMulkpinar/tap/cronbird
   ```

4. Commit and push to the tap.

Because the cask says `auto_updates true`, `brew upgrade` leaves installed copies
alone; the app updates itself. Updating the cask still matters for new installs.
