import { createApp } from "vue";
import App from "./App.vue";
import "./styles.css";
import {invoke,isTauri} from '@tauri-apps/api/core';
import {enableDesktopTiming} from './application/desktopPerformance';

if(isTauri())void enableDesktopTiming(events=>invoke<boolean>('trace_desktop_performance',{events}));
createApp(App).mount("#app");
