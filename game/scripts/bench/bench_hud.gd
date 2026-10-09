class_name BenchHud
extends CanvasLayer
## Phase 3B measurement overlay.
##
## Shows live frame/render/physics/memory metrics and, with `bench=N`, runs a timed window after a
## short warmup, then prints a single machine-readable line and publishes it to
## `window.__bench` for easy copy from the browser console:
##
##   BENCH players=4 scale=0.75 stress=600 drive=1 seed=… bench_s=12 boot_ms=… fps_avg=…
##         frame_ms_avg=… frame_ms_p95=… frame_ms_max=… proc_ms=… phys_ms=… draw=… prim=…
##         objects=… mem_mb=… method=gl_compatibility web=1
##
## Interpretation: if `proc_ms` + `phys_ms` is far below `frame_ms`, the frame is GPU/fill bound
## (lower `scale`); if they are close, it is CPU bound (fewer players/draw calls).

const WARMUP_SECONDS := 2.0

var _config: BenchConfig
var _label: Label
var _start_ms := 0
var _measure_started_ms := 0
var _boot_ms := -1.0
var _samples: Array[float] = []
var _measuring := false
var _finished := false
var _summary := ""
var _smooth_frame_ms := 0.0


func setup(config: BenchConfig) -> void:
	_config = config
	_start_ms = Time.get_ticks_msec()
	_boot_ms = _read_boot_ms()

	_label = Label.new()
	_label.horizontal_alignment = HORIZONTAL_ALIGNMENT_RIGHT
	_label.set_anchors_preset(Control.PRESET_TOP_RIGHT)
	_label.offset_left = -660.0
	_label.offset_top = 6.0
	_label.offset_right = -8.0
	_label.grow_vertical = Control.GROW_DIRECTION_END
	_label.add_theme_font_size_override("font_size", 15)
	_label.add_theme_color_override("font_color", Color(0.55, 1.0, 0.7))
	_label.add_theme_color_override("font_outline_color", Color(0, 0, 0))
	_label.add_theme_constant_override("outline_size", 4)
	add_child(_label)

	print("BENCH_START ", _config.describe(), " web=", 1 if OS.has_feature("web") else 0)


func _process(delta: float) -> void:
	if _label == null:
		return
	_smooth_frame_ms += (delta * 1000.0 - _smooth_frame_ms) * 0.15
	if not _finished:
		_update_measurement(delta)
	_label.text = _overlay_text()


func _update_measurement(delta: float) -> void:
	if _config.bench_seconds <= 0.0:
		return
	var elapsed := float(Time.get_ticks_msec() - _start_ms) / 1000.0
	if not _measuring:
		if elapsed >= WARMUP_SECONDS:
			_measuring = true
			_measure_started_ms = Time.get_ticks_msec()
		return
	if delta > 0.0 and delta < 1.0:
		_samples.append(delta)
	if float(Time.get_ticks_msec() - _measure_started_ms) / 1000.0 >= _config.bench_seconds:
		_finalize()


func _finalize() -> void:
	_finished = true
	if _samples.is_empty():
		_summary = "BENCH no samples collected"
		print(_summary)
		return

	var total := 0.0
	for sample in _samples:
		total += sample
	var frames := _samples.size()
	var avg_ms := total / float(frames) * 1000.0
	var sorted := _samples.duplicate()
	sorted.sort()
	var p95_ms: float = sorted[clampi(int(round(0.95 * float(frames - 1))), 0, frames - 1)] * 1000.0
	var max_ms: float = sorted[frames - 1] * 1000.0
	var fps_avg := float(frames) / total
	var proc_ms := Performance.get_monitor(Performance.TIME_PROCESS) * 1000.0
	var phys_ms := Performance.get_monitor(Performance.TIME_PHYSICS_PROCESS) * 1000.0
	var draw := int(Performance.get_monitor(Performance.RENDER_TOTAL_DRAW_CALLS_IN_FRAME))
	var prims := int(Performance.get_monitor(Performance.RENDER_TOTAL_PRIMITIVES_IN_FRAME))
	var objects := int(Performance.get_monitor(Performance.RENDER_TOTAL_OBJECTS_IN_FRAME))
	var mem_mb := Performance.get_monitor(Performance.MEMORY_STATIC) / 1048576.0
	var method := str(ProjectSettings.get_setting("rendering/renderer/rendering_method"))

	_summary = (
		"BENCH %s bench_s=%.0f boot_ms=%.0f fps_avg=%.1f frame_ms_avg=%.2f frame_ms_p95=%.2f "
		+ "frame_ms_max=%.2f proc_ms=%.2f phys_ms=%.2f draw=%d prim=%d objects=%d mem_mb=%.1f "
		+ "method=%s web=%d"
	) % [
		_config.describe(),
		_config.bench_seconds,
		_boot_ms,
		fps_avg,
		avg_ms,
		p95_ms,
		max_ms,
		proc_ms,
		phys_ms,
		draw,
		prims,
		objects,
		mem_mb,
		method,
		1 if OS.has_feature("web") else 0,
	]
	print(_summary)
	_publish_to_js()


func _publish_to_js() -> void:
	if not OS.has_feature("web") or not Engine.has_singleton("JavaScriptBridge"):
		return
	var js := Engine.get_singleton("JavaScriptBridge")
	js.eval("window.__bench = %s" % JSON.stringify(_summary), true)


func _overlay_text() -> String:
	var lines := PackedStringArray()
	lines.append("BENCH " + _config.describe())
	lines.append(
		"fps %d  frame %.1fms  proc %.2f  phys %.2f  draw %d  prim %d  mem %.0fMB"
		% [
			Engine.get_frames_per_second(),
			_smooth_frame_ms,
			Performance.get_monitor(Performance.TIME_PROCESS) * 1000.0,
			Performance.get_monitor(Performance.TIME_PHYSICS_PROCESS) * 1000.0,
			int(Performance.get_monitor(Performance.RENDER_TOTAL_DRAW_CALLS_IN_FRAME)),
			int(Performance.get_monitor(Performance.RENDER_TOTAL_PRIMITIVES_IN_FRAME)),
			Performance.get_monitor(Performance.MEMORY_STATIC) / 1048576.0,
		]
	)
	if _config.bench_seconds > 0.0:
		if _finished:
			lines.append("done, %d samples" % _samples.size())
		elif _measuring:
			lines.append("measuring… %d samples" % _samples.size())
		else:
			lines.append("warmup…")
	if _summary != "":
		lines.append(_summary)
	return "\n".join(lines)


func _read_boot_ms() -> float:
	if not OS.has_feature("web") or not Engine.has_singleton("JavaScriptBridge"):
		return -1.0
	var js := Engine.get_singleton("JavaScriptBridge")
	var value: Variant = js.eval("performance.now()", true)
	if value == null:
		return -1.0
	return float(value)
