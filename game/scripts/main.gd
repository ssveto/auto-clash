extends Node
## Phase 1/2 entrypoint.
##
## Local mode (default): keyboard/gamepad sources for `player_count` players.
## Network mode (`network_url` set): hosts a relay room with 4 phone-driven slots, shows the
## room code, and fills a PhoneInputSource per joined controller.

const MAX_PLAYERS := 4

@export_range(1, 4) var player_count := 2
## e.g. "ws://127.0.0.1:8443/ws" or "wss://192.168.1.20:8443/ws". Empty = local keyboard mode.
@export var network_url := ""

var _world: Node3D
var _router: InputRouter
var _split: SplitScreen
var _hud: DebugHud
var _vehicles: Array[Vehicle] = []
var _inputs: Array[PlayerInput] = []

var _network_mode := false
var _net: NetClient
var _source_by_slot: Array[PhoneInputSource] = []
var _source_by_player := {}

var _bench: BenchConfig
var _bench_hud: BenchHud
var _stress_city: StressCity


func _ready() -> void:
	_bench = BenchConfig.parse()
	if _bench.has_settings():
		# Bench runs standalone (local, no relay) so measurements are not perturbed by networking.
		if _bench.players > 0:
			player_count = clampi(_bench.players, 1, MAX_PLAYERS)
		_network_mode = false
	else:
		network_url = _resolve_network_url()
		_network_mode = network_url != ""

	_world = Node3D.new()
	_world.name = "World"
	add_child(_world)

	var arena := TestArena.new()
	arena.name = "TestArena"
	_world.add_child(arena)
	arena.build()

	if _bench.stress_buildings > 0:
		_stress_city = StressCity.new()
		_stress_city.name = "StressCity"
		_world.add_child(_stress_city)
		_stress_city.build(_bench.stress_buildings, _bench.seed)

	_router = InputRouter.new()
	_router.name = "InputRouter"
	add_child(_router)

	var count := MAX_PLAYERS if _network_mode else player_count
	var cameras: Array[Camera3D] = []
	for i in count:
		var source := _make_source(i)
		_inputs.append(_router.add_player(source))

		var vehicle := Vehicle.new()
		vehicle.name = "Vehicle%d" % i
		vehicle.tuning = VehicleTuning.new()
		vehicle.player_input = _inputs[i]
		_world.add_child(vehicle)
		vehicle.global_position = TestArena.spawn_point(i)
		_vehicles.append(vehicle)

		var chase := ChaseCamera.new()
		chase.name = "ChaseCamera%d" % i
		chase.target = vehicle
		cameras.append(chase)

	_split = SplitScreen.new()
	_split.name = "SplitScreen"
	add_child(_split)
	_split.set_anchors_and_offsets_preset(Control.PRESET_FULL_RECT)
	_split.setup(_world.get_world_3d(), cameras, _bench.render_scale)

	_hud = DebugHud.new()
	_hud.name = "DebugHud"
	add_child(_hud)
	_hud.setup(_vehicles, _inputs)

	if _bench.perf_overlay or _bench.bench_seconds > 0.0:
		_bench_hud = BenchHud.new()
		_bench_hud.name = "BenchHud"
		add_child(_bench_hud)
		_bench_hud.setup(_bench)

	if _network_mode:
		_start_network()


## On the web export, derive the relay WebSocket URL from the page origin so a served build
## hosts a room with no configuration. Falls back to the exported `network_url` (empty =
## local keyboard mode) on native.
func _resolve_network_url() -> String:
	if network_url != "":
		return network_url
	if not OS.has_feature("web") or not Engine.has_singleton("JavaScriptBridge"):
		return ""
	var js := Engine.get_singleton("JavaScriptBridge")
	var host := str(js.eval("window.location.host", true))
	if host == "":
		return ""
	var protocol := str(js.eval("window.location.protocol", true))
	var scheme := "wss://" if protocol == "https:" else "ws://"
	return "%s%s/ws" % [scheme, host]


func _make_source(index: int) -> InputSource:
	if _bench != null and _bench.auto_drive and not _network_mode:
		# Slight per-car phase offset so the four cameras do not move in lockstep.
		return BenchAutoInput.new(float(index) * 1.7, 0.85)
	if _network_mode:
		var phone := PhoneInputSource.new()
		_source_by_slot.append(phone)
		return phone
	if index == 0:
		return KeyboardSource.new(KeyboardSource.Layout.WASD)
	if index == 1:
		return KeyboardSource.new(KeyboardSource.Layout.ARROWS)
	# Players 3 and 4 fall back to gamepads 0 and 1.
	return GamepadSource.new(index - 2)


func _start_network() -> void:
	_hud.set_status("connecting to relay…")
	_net = NetClient.new()
	_net.name = "NetClient"
	add_child(_net)
	_net.room_created.connect(_on_room_created)
	_net.player_joined.connect(_on_player_joined)
	_net.player_left.connect(_on_player_left)
	_net.input_received.connect(_on_input_received)
	_net.error_received.connect(_on_net_error)
	_net.state_changed.connect(_on_net_state)
	_net.host_room(network_url)


func _on_room_created(code: String) -> void:
	_hud.set_status("ROOM  %s    (phones: /?room=%s)" % [code, code])
	print("room code: ", code)


func _on_player_joined(player_id: String, slot: int, name: String, resumed: bool) -> void:
	if slot < 0 or slot >= _source_by_slot.size():
		push_warning("joined slot %d out of range" % slot)
		return
	_source_by_player[player_id] = _source_by_slot[slot]
	print("player %s (%s) -> slot %d%s" % [player_id, name, slot, " (resumed)" if resumed else ""])


func _on_player_left(player_id: String, _slot: int, _reason: String) -> void:
	var source: PhoneInputSource = _source_by_player.get(player_id)
	if source != null:
		source.reset()


func _on_input_received(player_id: String, data: Dictionary) -> void:
	var source: PhoneInputSource = _source_by_player.get(player_id)
	if source != null:
		source.set_from_message(data)


func _on_net_error(code: String, message: String) -> void:
	_hud.set_status("relay error: %s (%s)" % [code, message])
	push_warning("relay error %s: %s" % [code, message])


func _on_net_state(state: String) -> void:
	if state == "closed":
		_hud.set_status("relay disconnected")
