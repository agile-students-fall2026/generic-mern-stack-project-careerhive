export async function seedMissingRecords(
  collection,
  records,
  keyFields = ['id']
) {
  if (!Array.isArray(records)) {
    throw new Error('Seed records must be an array.')
  }

  if (!Array.isArray(keyFields) || keyFields.length === 0) {
    throw new Error('Stable seed identifiers are required.')
  }

  const entries = records.map(record => {
    const filter = Object.fromEntries(
      keyFields.map(field => {
        const value = record[field]

        if (typeof value !== 'string' || !value.trim()) {
          throw new Error('Invalid seed identifier.')
        }

        return [field, value]
      })
    )

    return { filter, record }
  })

  let inserted = 0
  let existing = 0

  for (const { filter, record } of entries) {
    const result = await collection.updateOne(
      filter,
      { $setOnInsert: record },
      { upsert: true }
    )

    inserted += result.upsertedCount
    existing += result.matchedCount
  }

  return { inserted, existing }
}
