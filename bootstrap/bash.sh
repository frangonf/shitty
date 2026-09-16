#!/usr/bin/env bash
# shitty Bash integration. This file is read as an interactive Bash rcfile.
# It observes shell boundaries only; terminal bytes still flow unchanged to Ghostty.

if [[ ${__SHITTY_INTEGRATION_INSTALLED-} != 1 ]]; then
  __SHITTY_INTEGRATION_INSTALLED=1

  # Preserve the normal interactive startup before adding instrumentation.
  if [[ -r ${HOME-}/.bashrc ]]; then
    # shellcheck source=/dev/null
    source "${HOME}/.bashrc"
  fi

  __shitty_prompt_command() {
    local __shitty_status=$?
    local LC_ALL=C
    local __shitty_path=${PWD}
    local __shitty_encoded=
    local __shitty_char
    local __shitty_index
    local __shitty_ordinal

    for ((__shitty_index = 0; __shitty_index < ${#__shitty_path}; __shitty_index++)); do
      __shitty_char=${__shitty_path:__shitty_index:1}
      case ${__shitty_char} in
        [a-zA-Z0-9.~_/-])
          __shitty_encoded+=${__shitty_char}
          ;;
        *)
          printf -v __shitty_ordinal '%d' "'${__shitty_char}"
          printf -v __shitty_encoded '%s%%%02X' \
            "${__shitty_encoded}" "${__shitty_ordinal}"
          ;;
      esac
    done

    printf '\e]133;D;%d\a\e]7;file://%s%s\a' \
      "${__shitty_status}" "${HOSTNAME:-localhost}" "${__shitty_encoded}"
    return "${__shitty_status}"
  }

  __shitty_wrap_prompts() {
    local __shitty_status=$?
    if [[ ${PS1-} != *$'\e]133;A\a'* || ${PS1-} != *$'\e]133;B\a'* ]]; then
      PS1=$'\[\e]133;A\a\]'"${PS1-\s-\v\\$ }"$'\[\e]133;B\a\]'
    fi
    if [[ ${PS2-} != *$'\e]133;P;k=c\a'* || ${PS2-} != *$'\e]133;B\a'* ]]; then
      PS2=$'\[\e]133;P;k=c\a\]'"${PS2-> }"$'\[\e]133;B\a\]'
    fi
    return "${__shitty_status}"
  }

  __shitty_original_prompt_command=()
  case $(declare -p PROMPT_COMMAND 2>/dev/null) in
    'declare -a '*)
      __shitty_original_prompt_command=("${PROMPT_COMMAND[@]}")
      ;;
    *)
      if [[ -n ${PROMPT_COMMAND-} ]]; then
        __shitty_original_prompt_command=("${PROMPT_COMMAND}")
      fi
      ;;
  esac
  __shitty_wrap_prompts
  PROMPT_COMMAND=(
    __shitty_prompt_command
    "${__shitty_original_prompt_command[@]}"
    __shitty_wrap_prompts
  )
  PS0=$'\[\e]133;C\a\]'"${PS0-}"
fi
