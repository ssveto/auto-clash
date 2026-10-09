extends Node
## Phase 1 entrypoint: builds the test arena, a local input source per player, one Vehicle
## each, and the split-screen viewports. No networking yet.

@export_range(1, 4) var player_count := 2

var _world: Node3D
var _router: InputRouter
var _split: SplitScreen
var _hud: DebugHud
var _vehicles: Array[Vehicle] = []
var _inputs: Array[PlayerInput] = []


func _ready() -> void:
	_world = Node3D.new()
	_world.name = "World"
	add_child(_world)

	var arena := TestArena.new()
	arena.name = "TestArena"
	_world.add_child(arena)
	arena.build()

	_router = InputRouter.new()
	_router.name = "InputRouter"
	add_child(_router)

	var cameras: Array[Camera3D] = []
	for i in player_count:
		_inputs.append(_router.add_player(_make_source(i)))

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
	_split.setup(_world.get_world_3d(), cameras)

	_hud = DebugHud.new()
	_hud.name = "DebugHud"
	add_child(_hud)
	_hud.setup(_vehicles, _inputs)


func _make_source(index: int) -> InputSource:
	if index == 0:
		return KeyboardSource.new(KeyboardSource.Layout.WASD)
	if index == 1:
		return KeyboardSource.new(KeyboardSource.Layout.ARROWS)
	# Players 3 and 4 fall back to gamepads 0 and 1.
	return GamepadSource.new(index - 2)
