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

## 3. Syncing with Firebase (about 3 min)

Prep Pal uses the **Meal Planner's Firebase project** (`meal-planner-b6ad8`), because the account had reached its project limit. Sign-in and the GitHub address are already set up there. Prep Pal keeps its data in its own `prepPal` collection, apart from the Meal Planner's. The only thing to add is one rule.

1. Go to **console.firebase.google.com** and open the **meal-planner** project.
2. Open the menu (☰), then go to **Build** → **Firestore Database** → **Rules** tab.
3. Tap at the end of the line `match /databases/{database}/documents {` (near the top), then tap return to start a new line.
4. Paste this, then tap **Publish**:

```
    match /prepPal/{uid} {
      allow read, write: if request.auth != null && request.auth.uid == uid;
    }
```

Don't delete anything else in there. The rest is the Meal Planner's.

5. Reopen Prep Pal. It asks you to sign in, so tap **Continue with Google**. Anything you'd already set up on that phone carries over.

---

## Updating the app later
When files change, bump `VERSION` at the top of `sw.js` (e.g. `prep-pal-v2`) so phones pick up the new version. It arrives the next time the app is opened with signal, and shows on the open after that.

## Trying it without Firebase
Add `?local` to the end of the address to run it in on-this-phone-only mode, even once Firebase is set up.
