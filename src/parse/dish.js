export function buildDish({ name, price = null, description = null, currency = null }) {
  const note = price?.secondary
    ? `two prices: ${price.raw}`
    : price?.note
      ? price.raw
      : price?.perPerson
        ? `${price.raw} per person`
        : null;
  return {
    id: crypto.randomUUID(),
    name,
    description,
    price: price?.amount ?? null,
    currency: price?.currency || currency || null,
    priceNote: note,
    setMenu: price?.note === 'two for',
    perPerson: Boolean(price?.perPerson),
  };
}
