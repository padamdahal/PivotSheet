/**
 * DHIS2 App Platform configuration (d2.config.js)
 * Compatible with DHIS2 App Shell (@dhis2/cli-app-scripts) and DHIS2 App Management.
 */
const config = {
  type: 'app',
  name: 'pivotsheet-dhis2',
  title: 'PivotSheet Event Analytics',
  description:
    'Excel-like interactive pivot table and visualization workspace for DHIS2 Event Visualizations and live analytics URLs.',
  minDHIS2Version: '2.38',
  entryPoints: {
    app: './src/main.js',
  },
  pwa: {
    enabled: false,
  },
};

export default config;
