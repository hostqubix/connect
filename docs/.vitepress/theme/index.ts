import DefaultTheme from 'vitepress/theme';
import type { Theme } from 'vitepress';
import './custom.css';
import InstallCommand from './components/InstallCommand.vue';
import PlatformTabs from './components/PlatformTabs.vue';
import ScreenshotGallery from './components/ScreenshotGallery.vue';
import ScreenshotViewer from './components/ScreenshotViewer.vue';
import VersionSelector from './components/VersionSelector.vue';
import CommandReference from './components/CommandReference.vue';
import ReleaseHistory from './components/ReleaseHistory.vue';
import CompatibilityTable from './components/CompatibilityTable.vue';

const theme: Theme = {
  extends: DefaultTheme,
  enhanceApp({ app }) {
    app.component('InstallCommand', InstallCommand);
    app.component('PlatformTabs', PlatformTabs);
    app.component('ScreenshotGallery', ScreenshotGallery);
    app.component('ScreenshotViewer', ScreenshotViewer);
    app.component('VersionSelector', VersionSelector);
    app.component('CommandReference', CommandReference);
    app.component('ReleaseHistory', ReleaseHistory);
    app.component('CompatibilityTable', CompatibilityTable);
  },
};

export default theme;
