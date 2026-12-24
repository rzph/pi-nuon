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

# Explicit print (including in sourced scripts) bypasses display_output.
# Convert only structured values; delegate formatting flags and raw output.
alias pi-nuon-native-print = print
def pi-nuon-print-value [value: any] {
	if ($value | describe) =~ "^(table|list|record)(<|$)" {
		$value | to nuon --indent 2 --serialize
	} else {
		$value
	}
}

def print [--no-newline(-n), --stderr(-e), --raw(-r), ...rest: any] {
	let input = $in
	if $raw {
		$input | pi-nuon-native-print --raw --no-newline=$no_newline --stderr=$stderr ...$rest
	} else if ($rest | is-empty) {
		pi-nuon-print-value $input | pi-nuon-native-print --no-newline=$no_newline --stderr=$stderr
	} else {
		let values = ($rest | each --keep-empty {|value| pi-nuon-print-value $value })
		pi-nuon-native-print --no-newline=$no_newline --stderr=$stderr ...$values
	}
}
