/** The connection to OpenDeck. */

import { parseArgs } from "node:util";

import WebSocket from "ws";

import type { ButtonSettings, PluginSettings, SettingsMessage } from "../shared/settings.ts";

/** What OpenDeck sends, as far as this plugin needs it. */
export type Received =
	| { event: "didReceiveGlobalSettings"; payload?: { settings?: PluginSettings } }
	| {
			event: "willAppear" | "willDisappear" | "didReceiveSettings" | "keyDown";
			action: string;
			context: string;
			payload: { settings?: ButtonSettings };
	  }
	| { event: "propertyInspectorDidAppear" | "propertyInspectorDidDisappear"; context: string }
	| { event: "sendToPlugin"; context: string; payload: SettingsMessage }
	| { event: "systemDidWakeUp" };

export class Connection {
	#socket: WebSocket;
	#uuid: string;
	#registerEvent: string;

	constructor(argv: string[], closed: () => void) {
		const { values } = parseArgs({
			// They are given with a single dash.
			args: argv.map((argument) => (/^-(port|pluginUUID|registerEvent|info)$/.test(argument) ? `-${argument}` : argument)),
			options: { port: { type: "string" }, pluginUUID: { type: "string" }, registerEvent: { type: "string" }, info: { type: "string" } },
			strict: false,
		});
		this.#uuid = `${values.pluginUUID}`;
		this.#registerEvent = `${values.registerEvent}`;
		this.#socket = new WebSocket(`ws://127.0.0.1:${values.port}`);
		this.#socket.on("close", closed);
		this.#socket.on("error", (error) => {
			console.error("Lost the connection to OpenDeck:", error);
			closed();
		});
	}

	/** Tells OpenDeck that the plugin is ready. Nothing is received before that. */
	register(receive: (message: Received) => Promise<void>): void {
		this.#socket.on("message", (data) => void receive(JSON.parse(data.toString())));
		const register = () => {
			this.send({ event: this.#registerEvent, uuid: this.#uuid });
			this.send({ event: "getGlobalSettings", context: this.#uuid });
		};
		if (this.#socket.readyState == WebSocket.OPEN) register();
		else this.#socket.on("open", register);
	}

	send(message: { event: string; [field: string]: unknown }): void {
		if (this.#socket.readyState == WebSocket.OPEN) this.#socket.send(JSON.stringify(message));
	}

	saveSettings(settings: PluginSettings): void {
		this.send({ event: "setGlobalSettings", context: this.#uuid, payload: settings });
	}
}
