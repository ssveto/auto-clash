class_name BenchConfig
extends RefCounted
## Phase 3B measurement-pass configuration.
##
## The same build runs a whole matrix of viewport / render-scale / scene-load settings without
## code edits, from the web URL query string or native `--` user args:
##
##   https://<lan-ip>:8443/game/?players=4&scale=0.75&stress=600&drive=1&bench=12
##   godot --path game -- --players 4 --scale 0.75 --stress 600 --bench 12
##
## Knobs:
##   players  int   1..4      number of split-screen viewports
##   scale    float 0.25..1.0 SubViewport 3D render scale (the fill-rate knob)
##   stress   int   >=0       proxy city buildings to spawn (0 = plain arena)
##   drive    bool             auto-drive the cars so cameras move through the scene
##   perf     bool             show the live metrics overlay
##   bench    float seconds   run a timed summary and print one BENCH line
##   seed     int             deterministic layout seed
##
## As real content (OSM tracks) lands, `stress` is replaced by the real loader; the rest of the
## rig is unchanged.

var players := 0  # 0 = leave the scene default
var render_scale := 1.0
var stress_buildings := 0
var auto_drive := false
var perf_overlay := false
var bench_seconds := 0.0
var seed := 20261009


static func parse() -> BenchConfig:
	var config := BenchConfig.new()
	var values := _collect_values()

	config.players = int(values.get("players", 0))
	config.render_scale = clampf(float(values.get("scale", 1.0)), 0.25, 2.0)
	config.stress_buildings = maxi(int(values.get("stress", 0)), 0)
	config.auto_drive = _truthy(values.get("drive", "0"))
	config.perf_overlay = _truthy(values.get("perf", "0"))
	config.bench_seconds = maxf(float(values.get("bench", 0.0)), 0.0)
	config.seed = int(values.get("seed", 20261009))
	return config


## True when any knob was set, in which case the bench runs standalone (local mode, no relay).
func has_settings() -> bool:
	return (
		players > 0
		or not is_equal_approx(render_scale, 1.0)
		or stress_buildings > 0
		or auto_drive
		or perf_overlay
		or bench_seconds > 0.0
	)


func describe() -> String:
	return "players=%d scale=%.2f stress=%d drive=%d seed=%d" % [
		players, render_scale, stress_buildings, 1 if auto_drive else 0, seed
	]


static func _collect_values() -> Dictionary:
	var values := {}

	# Web: window.location.search, e.g. "?players=4&scale=0.75".
	var search := _web_search()
	if search != "":
		for pair in search.trim_prefix("?").split("&", false):
			var parts := pair.split("=", true, 1)
			if parts.size() == 2:
				values[parts[0]] = _url_decode(parts[1])

	# Native: user args after `--`, supporting `--key value`, `--key=value` and bare `--flag`.
	var args := OS.get_cmdline_user_args()
	var i := 0
	while i < args.size():
		var arg := args[i]
		if arg.begins_with("--"):
			var body := arg.trim_prefix("--")
			if body.contains("="):
				var kv := body.split("=", true, 1)
				values[kv[0]] = kv[1]
			elif i + 1 < args.size() and not args[i + 1].begins_with("--"):
				values[body] = args[i + 1]
				i += 1
			else:
				values[body] = "1"
		i += 1

	return values


static func _web_search() -> String:
	if not OS.has_feature("web") or not Engine.has_singleton("JavaScriptBridge"):
		return ""
	var js := Engine.get_singleton("JavaScriptBridge")
	return str(js.eval("window.location.search", true))


static func _url_decode(value: String) -> String:
	return value.replace("%20", " ").replace("+", " ")


static func _truthy(value: String) -> bool:
	var v := value.to_lower()
	return v == "1" or v == "true" or v == "yes" or v == "on"
