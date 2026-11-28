# Prep Pal: setup guide (all doable on your phone)

The app comes in two parts:
- **The app itself**: these files, hosted free on GitHub Pages.
- **Syncing (optional)**: Firebase (Google) keeps your plan and history in your account, so it follows you to a new phone and is backed up. Without it, everything is saved on the one phone.

You can start using it as soon as step 1 is done. Firebase can come later.

> **Tip for doing this on a phone:** the Firebase and GitHub settings pages are easier with the desktop layout.
> **iPhone (Safari):** tap **aA** in the address bar → **Request Desktop Website**.
> **Android (Chrome):** tap **⋮** → tick **Desktop site**.
> Pinch to zoom where needed.

---

## 1. Put the app on GitHub Pages (about 5 min)

1. Go to **github.com**, sign in, tap **+** (top right) → **New repository**.
2. Name it `prep-pal`, choose **Public** and tap **Create repository**. (Pages on a private repo needs a paid plan.)
3. Get the files into it: either ask Claude to push them for you, or tap **uploading an existing file** and upload everything from this folder, including the `icons` folder.
4. In the repo, tap **Settings** → **Pages** (in the left menu, or the menu under the repo name on a phone).
5. Under **Source** choose **Deploy from a branch**, pick **main** and **/ (root)**, and tap **Save**.
6. After a minute or two the app is live at **https://willparslow.github.io/prep-pal/**

## 2. Add it to the home screen (1 min)

1. Open the link on the phone **while you have signal**.
2. **iPhone (Safari):** tap **Share** → **Add to Home Screen**.
   **Android (Chrome):** tap **⋮** → **Install app** (or **Add to Home screen**).
3. Open it once from the new icon. From then on it works with no signal.

---

## 3. Optional: turn on syncing with Firebase (about 10 min)

### 3a. Create the project
1. Go to **console.firebase.google.com** and sign in with your Google account.
2. Tap **Create a project** (or **Get started**). Call it `prep-pal`. Switch **Google Analytics** off. Tap **Create project**, then **Continue**.

### 3b. Turn on sign-in
1. Open the menu (☰ top left on a phone) → **Build** → **Authentication** → **Get started**.
2. Under **Sign-in method**, tap **Google** → switch **Enable** on → pick your email as the support email → **Save**.
3. Tap **Add new provider** → **Email/Password** → switch the first **Enable** on → **Save**. (This is a backup in case Google sign-in misbehaves inside the home-screen app.)
4. Tap the **Settings** tab (still in Authentication) → **Authorised domains** → **Add domain** → type `willparslow.github.io` → **Add**.

### 3c. Create the database
1. Menu → **Build** → **Firestore Database** → **Create database**.
2. Location: **europe-west2 (London)**. Tap **Next**.
3. Choose **Start in production mode** → **Create**.
4. When it opens, tap the **Rules** tab. Select everything in the box and delete it, then paste in the rules below and tap **Publish**.

```
rules_version = '2';
service cloud.firestore {
  match /databases/{database}/documents {
    match /users/{uid} {
      allow read, write: if request.auth != null && request.auth.uid == uid;
    }
    match /{document=**} {
      allow read, write: if false;
    }
  }
}
```

These rules mean each person can only ever see their own plan.

### 3d. Connect the app
1. Tap the **cog** (next to Project Overview) → **Project settings**.
2. Scroll to **Your apps** → tap the **</>** (Web) icon.
3. Nickname: `prep-pal`. Leave **Firebase Hosting** unticked. Tap **Register app**.
4. Firebase shows a block of code with `const firebaseConfig = { apiKey: … }`. Copy just that block (from `{` to `}`).
5. **Easiest on a phone:** paste it into your chat with Claude and ask for it to be added. Or edit `firebase-config.js` in the repo yourself (tap the file → pencil icon), replace `null` with the block, and **Commit changes**.

These values are safe to put on a public website. What keeps your data private is the rules from 3c.

### 3e. Sign in
Open the app again (pull down to refresh, or close and reopen it). It now asks you to sign in. Tap **Continue with Google**.

Anything you'd already set up on that phone carries over the first time you sign in.

---

## Updating the app later
When files change, bump `VERSION` at the top of `sw.js` (e.g. `prep-pal-v2`) so phones pick up the new version. It arrives the next time the app is opened with signal, and shows on the open after that.

## Trying it without Firebase
Add `?local` to the end of the address to run it in on-this-phone-only mode, even once Firebase is set up.
