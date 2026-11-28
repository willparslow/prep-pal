# Prep Pal

Your daily calorie target, turned into breakfast, lunch and dinner, with each portion sized to fit.

- **Today:** each meal is sized to your target. Tick meals off as you eat them, or tap **Change** to log what you actually had (café breakfast, takeaway, anything) or swap the recipe. Meals you haven't eaten yet resize so the day still adds up.
- **Every day items** such as a morning latte are logged for you, and your meals are sized around them.
- **Variety nudges:** recipes you've had a lot get flagged, fresh ones are suggested first, and old favourites come back after a few weeks.
- **Your tastes:** tap any ingredient to swap it (chicken → turkey, rice → cauliflower rice and so on). Mark foods you don't like and they're swapped out everywhere. "Not for me" hides a recipe.
- **Prep:** a shopping list for the next 3 days or the week that you can tick off and share, a batch-cook list, and a week overview.
- **Recipes:** 50 built-in recipes, plus your own.
- **Built-in help:** a quick tour after setup, a Getting started checklist on Today that ticks itself off, and a Help page (the ? button) with plain-English answers and home-screen instructions.
- Works offline as a home-screen app. Syncs between devices once Firebase is set up.

Setup: see [SETUP.md](SETUP.md).

## Files
| File | What it is |
|---|---|
| `index.html`, `styles.css`, `app.js` | The app |
| `recipes.js` | The recipe library, ingredient swaps and quick-log options. Add recipes here. |
| `firebase-config.js` | Your Firebase settings (leave as `null` for on-this-phone only) |
| `firestore.rules` | Database security rules to paste into Firebase |
| `sw.js`, `manifest.webmanifest`, `icons/` | What makes it installable and work offline |

Calories are per-portion estimates.
