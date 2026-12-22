import { seedCatalog } from "../src/lib/catalog";
seedCatalog().then((n) => { console.log(`seeded ${n} products`); process.exit(0); });
