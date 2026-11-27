const path = require('path');
const CopyPlugin = require('copy-webpack-plugin');

module.exports = {
	mode: 'production',
	target: 'web',
	entry: './src/webview/index.ts',
	devtool: false,
	output: {
		filename: 'editor.js',
		path: path.resolve(__dirname, 'dist/webview'),
	},
	resolve: {
		extensions: ['.ts', '.js'],
		fallback: {
			fs: false,
			path: false,
			os: false,
			crypto: false,
			util: false,
		},
	},
	module: {
		rules: [
			{
				test: /\.tsx?$/,
				use: 'ts-loader',
				exclude: /node_modules/,
			},
			{
				test: /\.css$/,
				use: ['style-loader', 'css-loader'],
			},
		],
	},
	plugins: [
		new CopyPlugin({
			patterns: [
				{ from: 'katex.min.css', to: 'katex.min.css', context: path.resolve(__dirname, 'node_modules/katex/dist') },
				{ from: 'fonts', to: 'fonts', context: path.resolve(__dirname, 'node_modules/katex/dist') },
			],
		}),
	],
};
