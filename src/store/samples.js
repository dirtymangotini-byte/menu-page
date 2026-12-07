import { makeMenu } from './schema.js';

const dish = (name, price, description = null) => ({
  name,
  description,
  price,
  currency: '£',
  priceNote: null,
  setMenu: false,
  perPerson: false,
});

export const SAMPLE_MENUS = [
  makeMenu({
    name: 'Sample · Marigold Café',
    route: 'manual',
    sample: true,
    confidence: { kind: 'manual', dishCount: 7, pricedCount: 7, note: 'Sample menu · invented' },
    sections: [
      {
        name: 'Breakfast',
        dishes: [
          dish('The Full Marigold', '11.50', 'Bacon, sausage, eggs, beans, toast'),
          dish('Mushrooms on toast', '8.95', 'Garlic butter, sourdough'),
          dish('Buttermilk pancakes', '9.50', 'Maple syrup, blueberries'),
        ],
      },
      {
        name: 'Drinks',
        dishes: [
          dish('Flat white', '3.40', null),
          dish('Fresh orange', '3.80', null),
          dish('Pot of tea', '2.90', null),
          dish('Iced latte', '4.10', null),
        ],
      },
    ],
  }),
  makeMenu({
    name: 'Sample · The Copper Kettle',
    route: 'manual',
    sample: true,
    confidence: { kind: 'manual', dishCount: 6, pricedCount: 6, note: 'Sample menu · invented' },
    sections: [
      {
        name: 'Pub classics',
        dishes: [
          dish('Fish and chips', '15.95', 'Beer batter, mushy peas, tartare'),
          dish('Steak and ale pie', '16.50', 'Shortcrust pastry, gravy, chips'),
          dish('Halloumi burger', '14.25', 'Chilli jam, slaw'),
        ],
      },
      {
        name: 'Puddings',
        dishes: [
          dish('Sticky toffee pudding', '7.25', 'Butterscotch sauce'),
          dish('Ice cream', '5.50', 'Three scoops'),
          dish('Cheese board', '9.75', 'Chutney, crackers'),
        ],
      },
    ],
  }),
  makeMenu({
    name: 'Sample · Saffron House',
    route: 'manual',
    sample: true,
    confidence: { kind: 'manual', dishCount: 8, pricedCount: 8, note: 'Sample menu · invented' },
    sections: [
      {
        name: 'Starters',
        dishes: [
          dish('Onion bhaji', '4.95', 'Two pieces'),
          dish('Chicken tikka', '6.50', 'Mint chutney'),
          dish('Vegetable samosa', '4.50', null),
        ],
      },
      {
        name: 'Mains',
        dishes: [
          dish('Chicken tikka masala', '11.95', 'Creamy tomato sauce'),
          dish('Lamb rogan josh', '12.95', null),
          dish('Saag paneer', '9.50', null),
          dish('Garlic naan', '3.95', null),
          dish('Pilau rice', '3.50', null),
        ],
      },
    ],
  }),
];
