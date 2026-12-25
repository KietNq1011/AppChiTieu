import { StrictMode } from 'react'
import { createRoot } from 'react-dom/client'
import { registerSW } from 'virtual:pwa-register'
import App from './App'
import { isStandalone } from './lib/install' // gắn listener beforeinstallprompt sớm
import { initSheetSync } from './lib/sheetController'
import { initTheme } from './lib/theme'
import './styles.css'

initTheme()
// Tự đồng bộ Google Sheet (nếu đã bật trên máy này)
initSheetSync()

// Service worker: cache app để chạy offline, tự cập nhật khi có bản mới
registerSW({ immediate: true })

// App đã cài: xin trình duyệt không tự xóa dữ liệu khi thiếu dung lượng
if (isStandalone()) navigator.storage?.persist?.().catch(() => {})

createRoot(document.getElementById('root')!).render(
  <StrictMode>
    <App />
  </StrictMode>,
)
