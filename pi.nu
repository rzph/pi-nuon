# pi.nu — bundled nushell config for pi-nuon.
# Spawned by the extension via: nu --config <pi.nu> <script.nu>
# Override at runtime with the PI_NU_CONFIG environment variable.

$env.config = {
	# No banner, no footer: every displayed byte is a token for the agent.
	show_banner: false

	# Compact fallback for non-structured output (text, help, errors).
	table: {
		mode: rounded
		index_mode: never
		trim: { methodology: wrapping, wrapping_try_keep_words: true }
		header_on_separator: false
	}

	error_style: fancy
	float_precision: 4
	ls: { use_ls_colors: false, clickable_links: false }

	# The core optimization: every structured output (table/list/record) is
	# printed as indented nuon instead of an ASCII table. NB: bind `$in` to a
	# variable on the first line and print explicitly — in script mode, the
	# hook's returned value is not rendered and a reused `$in` comes back null.
	hooks: {
		display_output: {
			let v = $in
			let k = ($v | describe)
			if ($k | str contains "table") or ($k | str contains "list") or ($k | str contains "record") {
				print ($v | to nuon --indent 2)
			} else if ($k != "nothing") {
				print ($v | table)
			}
		}
		pre_prompt: []
		env_change: {}
	}
}
