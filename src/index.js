// Every named export here becomes a key on window.myDeckWidgets, which is how
// pydeck resolves a layer/widget `type` string against this custom library.
// Add more layers/widgets by exporting them alongside these.
export { ClusteredLabeledScatterplotLayer } from './clustered-labeled-scatterplot-layer';
export { SizeLegendWidget } from './size-legend-widget';
export { AnimationWidget } from './animation-widget';
export { TimelineAnimationWidget } from './timeline-animation-widget';
export { CameraPanelWidget } from './camera-panel-widget';
export { ClockWidget } from './clock-widget';
export { ChartWidget } from './chart-widget';
export { DrapedTileLayer } from './draped-tile-layer';

// Not a layer/widget: installs window.__cam, the video camera that render_animation and the
// Camera panel share.
import './camera-path';
export { ImageryGradeExtension } from './imagery-grade-extension';
export { GradedTerrainLayer } from './graded-terrain-layer';
