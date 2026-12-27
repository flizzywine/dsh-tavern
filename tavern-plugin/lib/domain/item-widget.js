// Native items keep their existing director/renderer contract; the pack owns authorization and settings.
export const isItemWidget = document => document?.runtime === 'items'
