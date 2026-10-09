class_name InputRouter
extends Node
## Owns one PlayerInput per local player and refreshes them from their sources each frame.
## Vehicles only ever see the PlayerInput resource, never the source.

var players: Array[PlayerInput] = []
var sources: Array[InputSource] = []


func add_player(source: InputSource) -> PlayerInput:
	var input := PlayerInput.new()
	players.append(input)
	sources.append(source)
	return input


func player_count() -> int:
	return players.size()


func get_input(index: int) -> PlayerInput:
	return players[index]


func _process(delta: float) -> void:
	for i in sources.size():
		sources[i].update(players[i], delta)
