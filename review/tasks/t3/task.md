The discount-and-tax calculation is duplicated in `src/cart.js` and `src/invoice.js`.
Refactor both modules to share one implementation in a new module `src/pricing.js`
without changing their observable behavior. Keep the existing exports and make all
tests pass. Do not change the tests.
