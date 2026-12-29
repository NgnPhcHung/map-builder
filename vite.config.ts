import react from '@vitejs/plugin-react'
import { defineConfig } from 'vite'
import { findRoads } from './tools/find-roads-server.ts'

export default defineConfig({ base: './', plugins: [react(), findRoads()] })
