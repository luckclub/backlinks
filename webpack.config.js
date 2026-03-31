const path = require('path');
const fs = require('fs');
const CopyPlugin = require('copy-webpack-plugin');
const MiniCssExtractPlugin = require('mini-css-extract-plugin');

// Load config.json if exists
let userConfig = {};
try {
  userConfig = JSON.parse(fs.readFileSync(path.resolve(__dirname, 'config.json'), 'utf-8'));
} catch {
  console.warn('config.json not found, using defaults. Copy config.example.json to config.json and fill in your values.');
}

module.exports = {
  entry: {
    'background': './src/background/index.ts',
    'popup/index': './src/popup/index.ts',
    'content-scripts/blog-analyzer': './src/content-scripts/blog-analyzer.ts',
    'content-scripts/comment-form-filler': './src/content-scripts/comment-form-filler.ts',
  },
  output: {
    path: path.resolve(__dirname, 'dist'),
    filename: '[name].js',
    clean: true,
  },
  module: {
    rules: [
      {
        test: /\.ts$/,
        use: 'ts-loader',
        exclude: /node_modules/,
      },
      {
        test: /\.css$/,
        use: [MiniCssExtractPlugin.loader, 'css-loader'],
      },
    ],
  },
  resolve: {
    extensions: ['.ts', '.js'],
  },
  plugins: [
    new MiniCssExtractPlugin({
      filename: '[name].css',
    }),
    new CopyPlugin({
      patterns: [
        {
          from: 'manifest.json',
          to: 'manifest.json',
          transform(content) {
            // Inject googleClientId from config.json into manifest
            if (userConfig.googleClientId) {
              const manifest = JSON.parse(content.toString());
              manifest.oauth2.client_id = userConfig.googleClientId;
              return JSON.stringify(manifest, null, 2);
            }
            return content;
          },
        },
        { from: 'assets', to: 'assets', noErrorOnMissing: true },
        { from: 'src/popup/index.html', to: 'popup/index.html' },
        { from: 'config.json', to: 'config.json', noErrorOnMissing: true },
      ],
    }),
  ],
  optimization: {
    minimize: false,
  },
  devtool: 'cheap-module-source-map',
};
