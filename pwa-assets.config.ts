import { defineConfig, minimal2023Preset } from '@vite-pwa/assets-generator/config'

// Sinh icon PWA từ public/logo.svg: `npm run icons`
export default defineConfig({
  headLinkOptions: { preset: '2023' },
  preset: {
    ...minimal2023Preset,
    maskable: { ...minimal2023Preset.maskable, resizeOptions: { background: '#2370cd' } },
    apple: { ...minimal2023Preset.apple, resizeOptions: { background: '#2370cd' } },
  },
  images: ['public/logo.svg'],
})
