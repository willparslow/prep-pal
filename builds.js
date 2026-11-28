// Build-your-own meals: a base with groups of add-ins. Each comes pre-filled with a sensible
// combo (defaults), which the app tops up or trims to fit the meal's calories. You can then
// swap, add and remove anything, or start from scratch.
//
// An option: [id, name, amount, unit, kcal, protein, carbs, fat, aisle, max]
//   amount + unit is ONE step: e.g. [.., 'Egg', 1, '', 72, ..] or [.., 'Blueberries', 40, 'g', 23, ..]
//   aisle: m meat & fish, d dairy & eggs, v fruit & veg, b bread, c cupboard, f freezer. max: most steps (default 4)
// A group: { id, name, pick: 'one' | 'many', min (steps needed, 0 = optional), top (used by "Top me up"),
//   mix (most different options "Top me up" will put together, default 2), opts }
// defaults: { optionId: steps }

const o = (id, name, amt, unit, kcal, p, c, f, cat, max) => ({ id, name, amt, unit, kcal, p, c, f, cat, max: max || 4 });

const FRUIT = [
  o('blueberries', 'Blueberries', 40, 'g', 23, 0.3, 5, 0.1, 'v'),
  o('strawberries', 'Strawberries', 80, 'g', 26, 0.5, 6, 0.2, 'v'),
  o('raspberries', 'Raspberries', 40, 'g', 21, 0.5, 5, 0.3, 'v'),
  o('banana', 'Banana', 1, '', 105, 1.3, 27, 0.4, 'v', 2),
  o('mango', 'Mango', 80, 'g', 48, 0.6, 12, 0.3, 'v'),
  o('apple', 'Apple, chopped', 1, '', 55, 0.3, 14, 0.2, 'v', 2),
];
const SWEET = [
  o('honey', 'Honey', 1, 'tsp', 21, 0, 6, 0, 'c'),
  o('maple', 'Maple syrup', 1, 'tsp', 17, 0, 4, 0, 'c'),
  o('pb', 'Peanut butter', 15, 'g', 90, 3.8, 2, 7.6, 'c', 3),
  o('choc', 'Dark chocolate chips', 10, 'g', 55, 0.7, 4.5, 4, 'c', 3),
  o('cinnamon', 'Cinnamon', 1, 'pinch', 0, 0, 0, 0, 'c', 1),
];
const WRAPS = [
  o('tortilla', 'Large tortilla wrap', 1, '', 210, 6, 36, 5, 'b', 2),
  o('wm-tortilla', 'Wholemeal tortilla wrap', 1, '', 200, 7, 33, 5, 'b', 2),
  o('low-wrap', 'Low-calorie wrap', 1, '', 100, 5, 14, 2.5, 'b', 2),
];
const SALAD = [
  o('lettuce', 'Lettuce', 30, 'g', 5, 0.4, 1, 0.1, 'v', 3),
  o('tomato', 'Tomato', 1, '', 18, 0.9, 3.5, 0.2, 'v', 3),
  o('cucumber', 'Cucumber', 50, 'g', 6, 0.3, 1, 0, 'v', 3),
  o('peppers', 'Peppers', 40, 'g', 12, 0.4, 2.4, 0.1, 'v', 3),
  o('red-onion', 'Red onion', 20, 'g', 8, 0.2, 2, 0, 'v', 2),
  o('sweetcorn', 'Sweetcorn', 40, 'g', 34, 1.1, 6, 0.6, 'c', 3),
];

export const BUILDS = [
  { id: 'k-granola', slots: ['b'], name: 'Yogurt and granola bowl', mins: 3,
    groups: [
      { id: 'base', name: 'Base', pick: 'one', min: 1, top: true, opts: [
        o('greek', '0% Greek yogurt', 100, 'g', 57, 10.3, 3.6, 0.4, 'd', 4),
        o('skyr', 'Skyr', 100, 'g', 64, 11, 4, 0.2, 'd', 4),
        o('natural', 'Natural yogurt', 100, 'g', 80, 5, 7, 3.5, 'd', 4),
      ] },
      { id: 'fruit', name: 'Fruit', pick: 'many', min: 0, top: true, opts: FRUIT },
      { id: 'crunch', name: 'Crunch', pick: 'many', min: 0, top: true, opts: [
        o('granola', 'Granola', 30, 'g', 135, 3, 19, 5, 'c'),
        o('nuts', 'Mixed nuts', 20, 'g', 125, 4, 2, 11, 'c', 3),
        o('chia', 'Chia seeds', 10, 'g', 49, 1.7, 4, 3.1, 'c', 2),
        o('pumpkin', 'Pumpkin seeds', 10, 'g', 57, 3, 1, 4.9, 'c', 3),
      ] },
      { id: 'sweet', name: 'Sweeten it', pick: 'many', min: 0, top: false, opts: SWEET },
      { id: 'boost', name: 'Protein boost', pick: 'many', min: 0, top: true, opts: [
        o('whey', 'Vanilla whey protein', 15, 'g', 60, 12, 1.5, 0.8, 'c', 2),
      ] },
    ],
    defaults: { greek: 2, blueberries: 1, strawberries: 1, granola: 1, honey: 1 } },

  { id: 'k-porridge', slots: ['b'], name: 'Porridge', mins: 8,
    groups: [
      { id: 'oats', name: 'Oats', pick: 'one', min: 1, top: true, opts: [
        o('oats', 'Porridge oats', 20, 'g', 75, 2.5, 12, 1.5, 'c', 5),
        o('jumbo', 'Jumbo oats', 20, 'g', 75, 2.5, 12, 1.5, 'c', 5),
      ] },
      { id: 'liquid', name: 'Made with', pick: 'one', min: 1, top: false, opts: [
        o('semi', 'Semi-skimmed milk', 100, 'ml', 47, 3.5, 4.8, 1.7, 'd', 4),
        o('oatmilk', 'Oat milk', 100, 'ml', 46, 0.3, 6.7, 1.5, 'd', 4),
        o('skimmed', 'Skimmed milk', 100, 'ml', 35, 3.5, 5, 0.1, 'd', 4),
        o('water', 'Water', 100, 'ml', 0, 0, 0, 0, 'c', 4),
      ] },
      { id: 'fruit', name: 'Fruit', pick: 'many', min: 0, top: true, opts: FRUIT },
      { id: 'sweet', name: 'Toppings', pick: 'many', min: 0, top: false, opts: SWEET },
      { id: 'boost', name: 'Protein boost', pick: 'many', min: 0, top: true, opts: [
        o('whey', 'Vanilla whey protein', 15, 'g', 60, 12, 1.5, 0.8, 'c', 2),
        o('greek', '0% Greek yogurt', 100, 'g', 57, 10.3, 3.6, 0.4, 'd', 2),
      ] },
    ],
    defaults: { oats: 3, semi: 2, banana: 1, honey: 1, whey: 1 } },

  { id: 'k-burrito', slots: ['b'], name: 'Breakfast burrito', mins: 15,
    groups: [
      { id: 'wrap', name: 'Wrap', pick: 'one', min: 1, top: false, opts: WRAPS },
      { id: 'protein', name: 'Protein', pick: 'many', min: 0, top: true, opts: [
        o('egg', 'Egg', 1, '', 72, 6.3, 0.4, 4.8, 'd', 5),
        o('bacon', 'Bacon medallion', 1, '', 40, 7, 0, 1.2, 'm', 4),
        o('sausage', 'Reduced-fat sausage', 1, '', 70, 6, 3, 3.8, 'm', 3),
        o('beans', 'Black beans', 40, 'g', 52, 3.4, 9, 0.2, 'c', 3),
        o('eggwhite', 'Liquid egg white', 60, 'ml', 30, 6.5, 0.4, 0, 'd', 3),
      ] },
      { id: 'cheese', name: 'Cheese', pick: 'many', min: 0, top: true, opts: [
        o('cheddar', 'Reduced-fat cheddar', 15, 'g', 47, 4, 0, 3.3, 'd', 3),
        o('feta', 'Feta', 15, 'g', 40, 2.3, 0.2, 3.3, 'd', 2),
      ] },
      { id: 'extras', name: 'Extras', pick: 'many', min: 0, top: false, opts: [
        o('avocado', 'Avocado', 30, 'g', 48, 0.6, 2.6, 4.4, 'v', 3),
        o('salsa', 'Salsa', 2, 'tbsp', 10, 0.4, 2, 0, 'c', 2),
        o('spinach', 'Spinach', 30, 'g', 7, 0.9, 1, 0.1, 'v', 2),
        o('peppers', 'Peppers', 40, 'g', 12, 0.4, 2.4, 0.1, 'v', 2),
        o('hotsauce', 'Hot sauce', 1, 'tsp', 1, 0, 0.2, 0, 'c', 2),
      ] },
    ],
    defaults: { tortilla: 1, egg: 2, bacon: 2, cheddar: 1, salsa: 1, spinach: 1 } },

  { id: 'k-omelette', slots: ['b', 'l'], name: 'Omelette', mins: 10,
    groups: [
      { id: 'eggs', name: 'Eggs', pick: 'one', min: 2, top: true, opts: [
        o('egg', 'Egg', 1, '', 72, 6.3, 0.4, 4.8, 'd', 5),
        o('eggwhite', 'Liquid egg white', 60, 'ml', 30, 6.5, 0.4, 0, 'd', 5),
      ] },
      { id: 'filling', name: 'Fillings', pick: 'many', min: 0, top: true, opts: [
        o('ham', 'Ham', 20, 'g', 22, 3.5, 0.2, 0.7, 'm', 3),
        o('cheddar', 'Cheddar', 15, 'g', 62, 3.8, 0, 5.2, 'd', 3),
        o('feta', 'Feta', 15, 'g', 40, 2.3, 0.2, 3.3, 'd', 2),
        o('mushrooms', 'Mushrooms', 40, 'g', 9, 1.2, 0.2, 0.2, 'v', 2),
        o('spinach', 'Spinach', 30, 'g', 7, 0.9, 1, 0.1, 'v', 2),
        o('peppers', 'Peppers', 40, 'g', 12, 0.4, 2.4, 0.1, 'v', 2),
        o('onion', 'Onion', 30, 'g', 12, 0.3, 2.7, 0, 'v', 2),
      ] },
      { id: 'side', name: 'On the side', pick: 'many', min: 0, top: true, opts: [
        o('toast', 'Wholemeal toast', 1, 'slice', 95, 4, 16, 1.2, 'b', 3),
        o('sourdough', 'Sourdough toast', 40, 'g', 105, 3.5, 20, 0.6, 'b', 3),
        o('butter', 'Butter', 5, 'g', 37, 0, 0, 4.1, 'd', 2),
        o('beans', 'Baked beans', 100, 'g', 80, 4.7, 13, 0.3, 'c', 2),
      ] },
      { id: 'cook', name: 'Cooked in', pick: 'one', min: 0, top: false, opts: [
        o('spray', 'Spray oil', 1, 'spray', 2, 0, 0, 0.2, 'c', 3),
        o('oil', 'Olive oil', 1, 'tsp', 40, 0, 0, 4.5, 'c', 2),
        o('butter-pan', 'Butter', 5, 'g', 37, 0, 0, 4.1, 'd', 2),
      ] },
    ],
    defaults: { egg: 3, ham: 1, cheddar: 1, spinach: 1, toast: 1, spray: 1 } },

  { id: 'k-wrap', slots: ['l'], name: 'Lunch wrap', mins: 5,
    groups: [
      { id: 'wrap', name: 'Wrap', pick: 'one', min: 1, top: false, opts: WRAPS },
      { id: 'protein', name: 'Protein', pick: 'many', min: 0, top: true, mix: 1, opts: [
        o('chicken', 'Cooked chicken', 50, 'g', 80, 15, 0, 2, 'm', 3),
        o('tuna', 'Tuna', 50, 'g', 55, 13, 0, 0.5, 'c', 2),
        o('ham', 'Ham', 20, 'g', 22, 3.5, 0.2, 0.7, 'm', 4),
        o('falafel', 'Falafel', 1, '', 57, 2.3, 5.4, 3.2, 'f', 5),
        o('halloumi', 'Light halloumi', 25, 'g', 64, 6, 0.5, 4, 'd', 3),
      ] },
      { id: 'sauce', name: 'Sauce', pick: 'many', min: 0, top: false, opts: [
        o('hummus', 'Hummus', 20, 'g', 60, 1.6, 2.5, 5, 'd', 3),
        o('mayo', 'Light mayonnaise', 1, 'tbsp', 35, 0.1, 1, 3.5, 'c', 2),
        o('chilli', 'Sweet chilli sauce', 1, 'tbsp', 30, 0, 7, 0, 'c', 2),
        o('tzatziki', 'Tzatziki', 30, 'g', 33, 1.4, 1.5, 2.3, 'd', 2),
      ] },
      { id: 'salad', name: 'Salad', pick: 'many', min: 0, top: false, opts: SALAD },
      { id: 'side', name: 'On the side', pick: 'many', min: 0, top: true, opts: [
        o('apple', 'Apple', 1, '', 55, 0.3, 14, 0.2, 'v', 2),
        o('crisps', 'Baked crisps', 25, 'g', 105, 1.5, 18, 3, 'c', 2),
        o('yogurt', 'High-protein yogurt', 1, 'pot', 90, 15, 6, 0.3, 'd', 2),
        o('bar', 'Protein bar', 1, '', 200, 20, 20, 7, 'c', 1),
      ] },
    ],
    defaults: { tortilla: 1, chicken: 2, hummus: 1, lettuce: 1, tomato: 1, cucumber: 1, apple: 1 } },

  { id: 'k-burrito-bowl', slots: ['l', 'd'], name: 'Burrito bowl', mins: 20,
    groups: [
      { id: 'base', name: 'Base', pick: 'one', min: 1, top: true, opts: [
        o('rice', 'Basmati rice (cooked)', 75, 'g', 98, 2, 21, 0.2, 'c', 5),
        o('brown', 'Brown rice (cooked)', 75, 'g', 92, 2, 19, 0.7, 'c', 5),
        o('cauli', 'Cauliflower rice', 75, 'g', 19, 1.5, 2, 0.2, 'f', 4),
      ] },
      { id: 'protein', name: 'Protein', pick: 'many', min: 0, top: true, opts: [
        o('chicken', 'Chicken breast', 50, 'g', 53, 12, 0, 0.6, 'm', 4),
        o('beef', '5% beef mince', 50, 'g', 62, 10.5, 0, 2.5, 'm', 4),
        o('prawns', 'King prawns', 50, 'g', 35, 8, 0, 0.3, 'm', 4),
        o('beans', 'Black beans', 40, 'g', 52, 3.4, 9, 0.2, 'c', 3),
      ] },
      { id: 'toppings', name: 'Toppings', pick: 'many', min: 0, top: false, opts: [
        o('salsa', 'Salsa', 2, 'tbsp', 10, 0.4, 2, 0, 'c', 2),
        o('cheddar', 'Reduced-fat cheddar', 15, 'g', 47, 4, 0, 3.3, 'd', 2),
        o('sourcream', 'Light soured cream', 30, 'g', 40, 1, 1.5, 3.5, 'd', 2),
        o('avocado', 'Avocado', 30, 'g', 48, 0.6, 2.6, 4.4, 'v', 3),
        o('sweetcorn', 'Sweetcorn', 40, 'g', 34, 1.1, 6, 0.6, 'c', 2),
        o('lettuce', 'Lettuce', 30, 'g', 5, 0.4, 1, 0.1, 'v', 2),
        o('jalapenos', 'Jalapeños', 15, 'g', 4, 0.1, 0.6, 0.1, 'c', 2),
      ] },
      { id: 'cook', name: 'Cooked in', pick: 'one', min: 0, top: false, opts: [
        o('oil', 'Olive oil', 1, 'tsp', 40, 0, 0, 4.5, 'c', 2),
        o('spray', 'Spray oil', 1, 'spray', 2, 0, 0, 0.2, 'c', 3),
      ] },
    ],
    defaults: { rice: 2, chicken: 3, beans: 1, salsa: 1, cheddar: 1, lettuce: 1, spray: 1 } },

  { id: 'k-salad', slots: ['l'], name: 'Big salad bowl', mins: 10,
    groups: [
      { id: 'leaves', name: 'Leaves', pick: 'one', min: 1, top: false, opts: [
        o('leaves', 'Mixed leaves', 50, 'g', 10, 1, 1, 0.2, 'v', 3),
        o('spinach', 'Spinach', 50, 'g', 12, 1.5, 1.5, 0.2, 'v', 3),
        o('rocket', 'Rocket', 40, 'g', 10, 1, 1.5, 0.3, 'v', 3),
      ] },
      { id: 'protein', name: 'Protein', pick: 'many', min: 0, top: true, mix: 2, opts: [
        o('chicken', 'Cooked chicken', 50, 'g', 80, 15, 0, 2, 'm', 3),
        o('tuna', 'Tuna', 50, 'g', 55, 13, 0, 0.5, 'c', 2),
        o('egg', 'Boiled egg', 1, '', 72, 6.3, 0.4, 4.8, 'd', 3),
        o('feta', 'Feta', 20, 'g', 53, 3, 0.3, 4.4, 'd', 2),
        o('halloumi', 'Light halloumi', 25, 'g', 64, 6, 0.5, 4, 'd', 3),
        o('chickpeas', 'Chickpeas', 40, 'g', 48, 2.9, 6.5, 1, 'c', 3),
      ] },
      { id: 'carbs', name: 'Something filling', pick: 'many', min: 0, top: true, opts: [
        o('potatoes', 'New potatoes', 100, 'g', 75, 1.7, 17, 0.3, 'v', 3),
        o('couscous', 'Couscous (cooked)', 75, 'g', 84, 2.8, 17, 0.1, 'c', 3),
        o('quinoa', 'Quinoa (cooked)', 75, 'g', 90, 3.3, 16, 1.4, 'c', 3),
        o('pitta', 'Wholemeal pitta', 1, '', 170, 6, 32, 1.5, 'b', 1),
      ] },
      { id: 'veg', name: 'Veg', pick: 'many', min: 0, top: false, opts: SALAD.filter((x) => x.id !== 'lettuce') },
      { id: 'dressing', name: 'Dressing', pick: 'many', min: 0, top: false, opts: [
        o('oil-lemon', 'Olive oil and lemon', 1, 'tsp', 40, 0, 0, 4.5, 'c', 3),
        o('balsamic', 'Balsamic glaze', 1, 'tbsp', 15, 0, 3.5, 0, 'c', 2),
        o('caesar', 'Light Caesar dressing', 15, 'ml', 40, 0.3, 1.5, 3.5, 'c', 2),
      ] },
    ],
    defaults: { leaves: 1, chicken: 2, egg: 1, potatoes: 1, tomato: 1, cucumber: 1, 'oil-lemon': 1 } },

  { id: 'k-stir-fry', slots: ['d'], name: 'Stir-fry', mins: 15,
    groups: [
      { id: 'base', name: 'Noodles or rice', pick: 'one', min: 1, top: true, opts: [
        o('egg-noodles', 'Egg noodles', 30, 'g', 108, 3.6, 21, 0.6, 'c', 5),
        o('rice-noodles', 'Rice noodles', 30, 'g', 108, 1.8, 24, 0.2, 'c', 5),
        o('rice', 'Basmati rice (cooked)', 75, 'g', 98, 2, 21, 0.2, 'c', 5),
      ] },
      { id: 'protein', name: 'Protein', pick: 'many', min: 0, top: true, opts: [
        o('chicken', 'Chicken breast', 50, 'g', 53, 12, 0, 0.6, 'm', 4),
        o('beef', 'Lean beef strips', 50, 'g', 63, 11, 0, 2, 'm', 4),
        o('prawns', 'King prawns', 50, 'g', 35, 8, 0, 0.3, 'm', 4),
        o('tofu', 'Firm tofu', 50, 'g', 60, 7, 1, 3.5, 'c', 4),
        o('egg', 'Egg', 1, '', 72, 6.3, 0.4, 4.8, 'd', 2),
      ] },
      { id: 'veg', name: 'Veg', pick: 'many', min: 0, top: false, opts: [
        o('mix', 'Stir-fry veg mix', 100, 'g', 30, 2, 5, 0.2, 'v', 3),
        o('pakchoi', 'Pak choi', 1, '', 15, 1.5, 2, 0.2, 'v', 2),
        o('broccoli', 'Tenderstem broccoli', 80, 'g', 27, 2.8, 2.5, 0.5, 'v', 2),
        o('peppers', 'Peppers', 40, 'g', 12, 0.4, 2.4, 0.1, 'v', 2),
        o('beansprouts', 'Beansprouts', 50, 'g', 16, 1.5, 2, 0.1, 'v', 2),
      ] },
      { id: 'sauce', name: 'Sauce', pick: 'many', min: 0, top: false, opts: [
        o('soy', 'Soy sauce', 1, 'tbsp', 10, 1.3, 1, 0, 'c', 2),
        o('sweetchilli', 'Sweet chilli sauce', 1, 'tbsp', 30, 0, 7, 0, 'c', 2),
        o('teriyaki', 'Teriyaki sauce', 1, 'tbsp', 25, 1, 5, 0, 'c', 2),
        o('oyster', 'Oyster sauce', 1, 'tbsp', 15, 0.3, 3, 0, 'c', 2),
        o('blackbean', 'Black bean sauce', 1, 'tbsp', 20, 0.8, 3.5, 0.4, 'c', 2),
      ] },
      { id: 'cook', name: 'Cooked in', pick: 'one', min: 0, top: false, opts: [
        o('sesame', 'Sesame oil', 1, 'tsp', 40, 0, 0, 4.5, 'c', 2),
        o('spray', 'Spray oil', 1, 'spray', 2, 0, 0, 0.2, 'c', 3),
      ] },
    ],
    defaults: { 'egg-noodles': 2, chicken: 3, mix: 2, soy: 1, sweetchilli: 1, sesame: 1 } },
];
