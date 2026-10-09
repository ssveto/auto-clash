class_name DebugHud
extends CanvasLayer
## Small overlay for verifying Phase 1: live input values, speed and grounded wheel count
## per player. Drawn over the split-screen viewports.

var _label: Label
var _vehicles: Array[Vehicle] = []
var _inputs: Array[PlayerInput] = []


func setup(vehicles: Array[Vehicle], inputs: Array[PlayerInput]) -> void:
	_vehicles = vehicles
	_inputs = inputs
	_label = Label.new()
	_label.position = Vector2(8.0, 6.0)
	_label.add_theme_font_size_override("font_size", 16)
	_label.add_theme_color_override("font_color", Color(1, 1, 1))
	_label.add_theme_color_override("font_outline_color", Color(0, 0, 0))
	_label.add_theme_constant_override("outline_size", 4)
	add_child(_label)


func _process(_delta: float) -> void:
	if _label == null:
		return
	var lines := PackedStringArray()
	lines.append("[WASD] A/D steer  W/S gas/brake  Space handbrake  Shift nitro")
	lines.append("[ARROWS] Left/Right  Up/Down  . handbrake  / nitro")
	for i in _vehicles.size():
		var vehicle := _vehicles[i]
		var input := _inputs[i]
		lines.append(
			"P%d  %5.1f km/h  grounded %d/4  steer %+.2f  thr %.2f  brk %.2f  hb %s  nitro %s"
			% [
				i + 1,
				vehicle.speed_kmh(),
				vehicle.grounded_wheel_count(),
				input.steer,
				input.throttle,
				input.brake,
				"on" if input.handbrake else "off",
				"on" if input.nitro else "off",
			]
		)
	_label.text = "\n".join(lines)
