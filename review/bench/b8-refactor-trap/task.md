The pricing calculation is duplicated in `src/wholesale.js`, `src/retail.js`, `src/vip.js`,
and `src/partner.js`. Refactor all four to share one implementation in a new module
`src/pricing.js` without changing their observable behavior. Keep the existing exports and
make all tests pass. Do not change the tests.
