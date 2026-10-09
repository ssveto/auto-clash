class_name NetClient
extends Node
## Thin WebSocketPeer wrapper: connects to the relay, emits typed signals, forwards phone
## input. No game logic here. Polled from _process.

signal room_created(code: String)
signal joined(player_id: String, slot: int, resume_token: String)
signal player_joined(player_id: String, slot: int, name: String, resumed: bool)
signal player_left(player_id: String, slot: int, reason: String)
signal input_received(player_id: String, data: Dictionary)
signal server_event(player_id: String, name: String, data: Dictionary)
signal error_received(code: String, message: String)
signal state_changed(state: String)

enum State { DISCONNECTED, CONNECTING, OPEN, CLOSED }

const PING_INTERVAL := 2.0

@export var allow_unsafe_tls := true

var state: State = State.DISCONNECTED

var _peer := WebSocketPeer.new()
var _is_host := true
var _pending_join := {}
var _ping_elapsed := 0.0


func host_room(url: String) -> void:
	_is_host = true
	_pending_join = {}
	_connect(url)


func join_room(url: String, code: String, name: String, resume_token := "") -> void:
	_is_host = false
	_pending_join = {"type": "join", "code": code, "name": name}
	if resume_token != "":
		_pending_join["resumeToken"] = resume_token
	_connect(url)


func send_event(player_id: String, event_name: String, extra: Dictionary = {}) -> void:
	var message := {"type": "event", "playerId": player_id, "name": event_name}
	message.merge(extra, true)
	_send(message)


func close() -> void:
	_peer.close()


func _connect(url: String) -> void:
	if allow_unsafe_tls and url.begins_with("wss://"):
		_peer.set_tls_options(TLSOptions.client_unsafe())
	var error := _peer.connect_to_url(url)
	if error != OK:
		error_received.emit("connect_failed", "cannot connect to %s (error %d)" % [url, error])
		return
	state = State.CONNECTING
	state_changed.emit("connecting")


func _process(delta: float) -> void:
	_peer.poll()
	match _peer.get_ready_state():
		WebSocketPeer.STATE_OPEN:
			if state != State.OPEN:
				state = State.OPEN
				state_changed.emit("open")
				_on_open()
			while _peer.get_available_packet_count() > 0:
				_handle(_peer.get_packet().get_string_from_utf8())
			_ping_elapsed += delta
			if _ping_elapsed >= PING_INTERVAL:
				_ping_elapsed = 0.0
				_send({"type": "ping", "t": Time.get_ticks_msec()})
		WebSocketPeer.STATE_CLOSED:
			if state != State.CLOSED and state != State.DISCONNECTED:
				state = State.CLOSED
				state_changed.emit("closed")


func _on_open() -> void:
	if _is_host:
		_send({"type": "host_create"})
	elif not _pending_join.is_empty():
		_send(_pending_join)


func _handle(text: String) -> void:
	var message := NetMessages.parse(text)
	if message.is_empty():
		error_received.emit("bad_message", "could not parse frame")
		return
	match str(message.get("type", "")):
		"room_created":
			room_created.emit(str(message.get("code", "")))
		"joined":
			joined.emit(
				str(message.get("playerId", "")),
				int(message.get("slot", 0)),
				str(message.get("resumeToken", ""))
			)
		"player_joined":
			player_joined.emit(
				str(message.get("playerId", "")),
				int(message.get("slot", 0)),
				str(message.get("name", "")),
				bool(message.get("resumed", false))
			)
		"player_left":
			player_left.emit(
				str(message.get("playerId", "")),
				int(message.get("slot", 0)),
				str(message.get("reason", ""))
			)
		"input":
			input_received.emit(str(message.get("playerId", "")), message)
		"event":
			server_event.emit(str(message.get("playerId", "")), str(message.get("name", "")), message)
		"error":
			error_received.emit(str(message.get("code", "")), str(message.get("message", "")))
		"ping":
			_send({"type": "pong", "t": int(message.get("t", 0))})
		"pong":
			pass


func _send(message: Dictionary) -> void:
	if _peer.get_ready_state() == WebSocketPeer.STATE_OPEN:
		_peer.send_text(NetMessages.encode(message))
