// What an older web view lacks, for code that runs in a worker (the page has its own: core/polyfills.js)
if (!Promise.withResolvers) Promise.withResolvers = function () { let resolve, reject; const promise = new this((a, b) => { resolve = a; reject = b; }); return { promise, resolve, reject }; };
