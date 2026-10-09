class_name DebugHud
extends CanvasLayer
## Small overlay for verifying Phase 1/2: live input values, speed and grounded wheel count
## per player, plus a network status line. Drawn over the split-screen viewports.

var _label: Label
var _status: Label
var _vehicles: Array[Vehicle] = []
var _inputs: Array[PlayerInput] = []
var _status_text := ""


func setup(vehicles: Array[Vehicle], inputs: Array[PlayerInput]) -> void:
	_vehicles = vehicles
	_inputs = inputs

	_status = Label.new()
	_status.position = Vector2(8.0, 6.0)
	_status.add_theme_font_size_override("font_size", 20)
	_status.add_theme_color_override("font_color", Color(1.0, 0.85, 0.3))
	_status.add_theme_color_override("font_outline_color", Color(0, 0, 0))
	_status.add_theme_constant_override("outline_size", 5)
	add_child(_status)

	_label = Label.new()
	_label.position = Vector2(8.0, 34.0)
	_label.add_theme_font_size_override("font_size", 16)
	_label.add_theme_color_override("font_color", Color(1, 1, 1))
	_label.add_theme_color_override("font_outline_color", Color(0, 0, 0))
	_label.add_theme_constant_override("outline_size", 4)
	add_child(_label)


func set_status(text: String) -> void:
	_status_text = text
	if _status != null:
		_status.text = text


func _process(_delta: float) -> void:
	if _label == null:
		return
	var lines := PackedStringArray()
	if _status_text == "":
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
