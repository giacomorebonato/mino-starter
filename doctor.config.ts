import { defineConfig } from 'react-doctor/api'

// The React Doctor loader reads only the default export of the config file
// (`imported?.default ?? imported` in its jiti import); the lint rule that
// prefers named exports cannot apply here.
// eslint-disable-next-line import/no-default-export
export default defineConfig({
	// Full scan of the repo; any error-severity finding exits non-zero.
	blocking: 'error',
	// Socket.dev dependency scoring is a network call on every full scan. Keep the
	// gate offline and deterministic; opt in ad hoc with `bunx react-doctor --supply-chain`.
	supplyChain: { enabled: false },
})
