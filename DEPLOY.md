# Deploying LocalPack to Microsoft Store ($0 Cost, Auto-Signed by Microsoft)

You build the Windows `.msix` package **from Linux** using free GitHub Actions `windows-latest` runners, and Microsoft Store signs the `.msix` for free during submission.

---

## Step 1: Reserve App & Copy Partner Center Identity (Once Microsoft Validation Finishes)
1. Open Microsoft Partner Center (`https://partner.microsoft.com/dashboard`) → **Apps and games** → **New product** → **MSIX or PWA app**.
2. Reserve the name: **`LocalPack - Offline Image & PDF Toolkit`**.
3. Go to **Product management → Product identity** and copy:
   - `Package/Identity/Name`
   - `Package/Identity/Publisher` (starts with `CN=...`)
4. Paste those two values into `src-tauri/windows/AppxManifest.xml`.

## Step 2: Build the MSIX Automatically on GitHub Actions
1. Push `02-ms-store-app/` to a GitHub repository.
2. Open the **Actions** tab → **Build Microsoft Store MSIX** → **Run workflow** (or push a `v1.0.0` tag).
3. Download the `localpack-msix-x64` artifact (`localpack-x64.msix`).

## Step 3: Submit to Microsoft Store
1. In Partner Center → **Packages**, upload `localpack-x64.msix` (Microsoft automatically code-signs it for free!).
2. Under **Pricing and availability**, set price to **$2.99 USD** (optional 7-day free trial).
3. Paste the copy from `STORE_LISTING.md`, declare **No personal data collected / 100% offline**, and click **Submit for certification**.
