const MitoQuickEntry = (() => {
  'use strict';

  const defaultCategories = ['Food', 'Clothing', 'Entertainment', 'Tech', 'Groceries', 'Car', 'Bills', 'Rent', 'Health', 'Home', 'Education', 'Travel', 'Other'];
  // Specific phrases take priority over an individual word such as "phone" or "car".
  const rules = [
    ['Bills', /\b(phone plan|phone bill|mobile plan|mobile recharge|internet bill|power bill|gas bill|electricity bill|water bill|broadband|intbill|phoneplan)\b/],
    ['Food', /\b(uber eats|olive oil|cooking oil|coconut oil|food truck|ice cream|fast food)\b/],
    ['Car', /\b(engine oil|motor oil|oil change|car wash|car service|bus pass|train fare|rego|petrol|diesel)\b/],
    ['Tech', /\b(gaming pc|gaming console|graphics card|smart watch|smart tv|usb cable|power bank|hard drive|sd card|sim card|playstation|xbox|apple (watch|pencil|iphone|ipad|macbook))\b/],
    ['Home', /\bhardware store\b/],
    ['Clothing', /\b(clothing|clothes|apparel|fashion|shirts?|tshirts?|tees?|shoes?|sneakers?|boots?|sandals?|trainers?|trousers?|pants?|jeans|skirts?|socks?|jackets?|shorts|dresses|dress|coats?|hoodies?|jumpers?|sweaters?|blouses?|suits?|uniforms?|leggings?|underwear|scarves|scarf|belts?|uniqlo|adidas|nike)\b/],
    ['Food', /\b(food|meats?|beef|lamb|pork|chickens?|turkey|seafood|fish|salmon|tuna|steaks?|sausages?|eggs?|fruits?|apples?|bananas?|oranges?|berries|vegetables?|veg|potatoes|tomatoes|carrots?|onions?|milk|cheese|yogh?urt|butter|bread|rice|lentils?|dal|salt|spices?|pasta|noodles?|ramen|pizza|burgers?|sandwich(es)?|salads?|curry|sushi|chips|cookies?|cakes?|bakery|coffee|espresso|latte|tea|coke|juice|drinks?|takeaway|restaurants?|dining|lunch|breakfast|dinner|snacks?|kfc|mcd|mcdonalds|biryani|biriyani|nehari|roti|haleem|tehari)\b/],
    ['Tech', /\b(tech|technology|electronics?|smartphones?|phones?|iphones?|ipads?|tablets?|pcs?|computers?|laptops?|macbooks?|monitors?|displays?|keyboards?|mice|mouse|printers?|headphones?|earbuds?|chargers?|adapters?|cables?|routers?|modems?|software|hardware|ssds?|cpus?|gpus?|usbs?|airpods?|airtags?|pixel|galaxy|geforce)\b/],
    ['Entertainment', /\b(entertainment|cinemas?|movies?|films?|theat(res?|ers?)|concerts?|festivals?|gigs?|bowling|arcades?|gaming|games?|museums?|exhibitions?|aquariums?|zoos?|karaoke|hoyts|event cinemas?|netflix|spotify|disney plus|ticketmaster)\b/],
    ['Car', /\b(cars?|fuel|buses|bus|uber|taxi|metro|trams?|parking|tyres?|tires?|tolls?|buscard|metropass|mechanic|transport)\b/],
    ['Bills', /\b(bills?|utilities|electricity|gas|internet|insurance|subscriptions?|chatgpt|gpt|icloud|belong)\b/],
    ['Rent', /\b(rent|rental bond|bond|lease|mortgage)\b/],
    ['Health', /\b(health|pharmacy|chemist|prescriptions?|medicines?|dentist|doctors?|medical|optometrist|physio|hospital|vitamins?)\b/],
    ['Home', /\b(furniture|cleaning|detergent|bedding|towels?|sofa|kitchenware|utensils?|toiletries|shampoo|toothpaste|laundry|hardware store|ikea|bunnings)\b/],
    ['Education', /\b(education|tuition|textbooks?|stationery|courses?|university|school fees|bookshop)\b/],
    ['Travel', /\b(travel|flights?|airfare|hotels?|hostels?|accommodation|airbnb|airline|luggage)\b/],
    ['Groceries', /\b(grocery|groceries|supermarket|woolworths|woolies|coles|aldi|costco|iga)\b/]
  ];
  const genericWords = new Set(('the a an of and for to at in from with shop store buy bought purchase payment online new large small medium pack sale blue red green black white fresh').split(' '));

  function words(text) {
    return String(text || '').normalize('NFKD').replace(/\p{M}/gu, '').toLowerCase()
      .replace(/['’]/g, '').replace(/[^\p{L}\p{N}]+/gu, ' ').trim();
  }

  function categoryFor(item, history = []) {
    const key = words(item);
    if (!key) return 'Other';
    const rule = rules.find(([, pattern]) => pattern.test(key));
    let exact = null;
    let exactRank = '';
    const distinct = key.split(' ').filter(word => word.length >= 3 && !genericWords.has(word));
    let bestScore = 0;
    const suggestions = new Set();
    for (const row of history) {
      if (!row.category || !row.item) continue;
      const oldKey = words(row.item);
      if (oldKey === key) {
        // Explicit choices win. Sorting by date and ID gives the same suggestion after sync.
        const rank = [row.categoryConfirmed ? '1' : '0',row.date || '',row.id || ''].join('|');
        if (rank > exactRank) { exact = row; exactRank = rank; }
        continue;
      }
      if (rule || !row.categoryConfirmed || !distinct.length) continue;
      const oldWords = new Set(oldKey.split(' ').filter(word => word.length >= 3 && !genericWords.has(word)));
      const shared = distinct.filter(word => oldWords.has(word)).length;
      const score = shared / Math.max(distinct.length, oldWords.size);
      if (score < 0.5 || score < bestScore) continue;
      if (score > bestScore) suggestions.clear();
      bestScore = score;
      suggestions.add(row.category);
    }
    if (exact?.categoryConfirmed) return exact.category;
    if (rule) return rule[0];
    if (exact && exact.category !== 'Other') return exact.category;
    return suggestions.size === 1 ? [...suggestions][0] : 'Other';
  }

  function numberToken(token) {
    if (!/^[+-]?\$?(?:(?:\d{1,3}(?:,\d{3})+|\d+)(?:\.\d+)?|\.\d+)$/.test(token || '')) return NaN;
    return Number(token.replace(/[$,]/g, ''));
  }

  const commands = new Map([
    ...['i','income','salary','pay','earned','wage'].map(word => [word,'income']),
    ...['h','work','worked','hours','shift'].map(word => [word,'work'])
  ]);

  function parse(raw, history = [], categories = [], defaultType = 'expense') {
    const text = String(raw || '').trim();
    if (!text) return null;
    const tokens = text.split(/\s+/);
    const last = tokens.at(-1).toLowerCase();
    const prefixType = commands.get(tokens[0].toLowerCase());
    // A full word at the end of an existing prefix entry can be part of its label.
    const wordSuffix = (last === 'income' || last === 'work') && (!prefixType || Number.isFinite(numberToken(tokens.at(-2))));
    const suffix = tokens.length > 1 && (last === 'i' || last === 'h' || wordSuffix);
    const type = suffix ? commands.get(last) : prefixType || defaultType;
    if (type !== 'expense') {
      const rest = suffix ? tokens.slice(0,-1) : prefixType ? tokens.slice(1) : tokens;
      const index = prefixType && !suffix ? rest.findIndex(token => Number.isFinite(numberToken(token))) : rest.length-1;
      const value = numberToken(rest[index]);
      if (!Number.isFinite(value) || (type === 'work' && value <= 0)) {
        return {type,error:type === 'work' ? 'Enter positive hours, e.g. Print 7.5 H.' : 'Enter an amount, e.g. Print 20 I.'};
      }
      const label = rest.filter((_, i) => i !== index).join(' ');
      return type === 'work' ? {type,hours:value,place:label} : {type,amount:value,label:label || 'Income'};
    }
    const amount = numberToken(tokens.pop());
    let item = tokens.join(' ');
    if (!Number.isFinite(amount) || !item) return {type,error:'Enter an item followed by its amount, e.g. Print 20.'};
    const explicit = item.match(/^([^:]+):\s*(.+)$/);
    if (explicit) {
      return {type,item:explicit[2].trim(),amount,category:explicit[1].trim(),explicitCategory:true};
    }
    // Before the colon syntax Mito accepted a saved category followed by the item.
    // Preserve it for custom categories without dropping the start of "phone case" or "food truck".
    const category = [...categories, 'Charity'].filter(name => !defaultCategories.includes(name) && name !== 'Clothes')
      .sort((a,b) => b.length - a.length)
      .find(name => item.toLowerCase().startsWith(name.toLowerCase()+' '));
    if (category) {
      item = item.slice(category.length).trim();
      return {type,item,amount,category,explicitCategory:true};
    }
    return {type,item,amount,category:categoryFor(item,history),explicitCategory:false};
  }

  return {parse,categoryFor,defaultCategories};
})();

if (typeof module !== 'undefined' && module.exports) module.exports = MitoQuickEntry;
