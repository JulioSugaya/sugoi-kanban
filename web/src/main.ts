import { createPinia } from 'pinia'
import { createApp } from 'vue'
import App from './App.vue'
import { createAppRouter } from './router'
import { initTheme } from './theme'
import './styles/tokens.css'
import './styles/base.css'

initTheme()
createApp(App).use(createPinia()).use(createAppRouter()).mount('#app')
