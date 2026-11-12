#!/usr/bin/env zsh
# shitty zsh integration. This file is used as a temporary interactive .zshrc.
# It observes shell boundaries and adds a multiline ZLE widget; terminal bytes
# still flow unchanged to Ghostty.

__shitty_temp_zdotdir=${SHITTY_TEMP_ZDOTDIR-}
ZDOTDIR=${SHITTY_USER_ZDOTDIR:-${HOME}}
# Keep the marker token in a non-exported shell variable. Child processes
# (including anything user configuration starts) must not be able to read it
# and forge trusted command boundaries.
typeset -g __SHITTY_OSC_TOKEN=${SHITTY_OSC133_TOKEN-}
unset SHITTY_TEMP_ZDOTDIR SHITTY_USER_ZDOTDIR SHITTY_OSC133_TOKEN

# Remove the private bootstrap before user code runs, while this open startup
# file can still finish. User configuration sees its normal ZDOTDIR.
if [[ -n ${__shitty_temp_zdotdir} ]]; then
  command rm -rf -- "${__shitty_temp_zdotdir}" 2>/dev/null || true
fi
unset __shitty_temp_zdotdir

# Preserve the normal interactive startup before adding instrumentation.
if [[ -r ${ZDOTDIR}/.zshrc ]]; then
  source "${ZDOTDIR}/.zshrc"
fi

if [[ ${__SHITTY_INTEGRATION_INSTALLED-} != 1 ]]; then
  typeset -g __SHITTY_INTEGRATION_INSTALLED=1

  # Programs such as regular-mode Pi render their own OSC 133 zones. Tagging
  # our shell lifecycle markers with this session's token lets the terminal
  # trust only the integration it launched.
  typeset -g __SHITTY_OSC_TAG=
  if [[ -n ${__SHITTY_OSC_TOKEN-} ]]; then
    __SHITTY_OSC_TAG=";shitty=${__SHITTY_OSC_TOKEN}"
  fi
  unset __SHITTY_OSC_TOKEN

  __shitty_uri_path() {
    local __shitty_status=$?
    emulate -L zsh
    setopt localoptions nomultibyte
    local __shitty_path=${PWD}
    local __shitty_encoded=
    local __shitty_char
    local __shitty_hex
    local __shitty_index

    for ((__shitty_index = 1; __shitty_index <= ${#__shitty_path}; __shitty_index++)); do
      __shitty_char=${__shitty_path[__shitty_index]}
      if [[ ${__shitty_char} == [a-zA-Z0-9.~_/-] ]]; then
        __shitty_encoded+=${__shitty_char}
      else
        printf -v __shitty_hex '%02X' "'${__shitty_char}"
        __shitty_encoded+="%${__shitty_hex}"
      fi
    done
    REPLY=${__shitty_encoded}
    return ${__shitty_status}
  }

  __shitty_precmd_start() {
    local __shitty_status=$?
    __shitty_uri_path
    printf '\e]133;D;%d%s\a\e]7;file://%s%s\a' \
      ${__shitty_status} "${__SHITTY_OSC_TAG}" "${HOST:-localhost}" "${REPLY}"
    return ${__shitty_status}
  }

  __shitty_preexec() {
    printf '\e]133;C%s\a' "${__SHITTY_OSC_TAG}"
  }

  __shitty_wrap_prompts() {
    local __shitty_status=$?
    local __shitty_start=$'\e]133;A'"${__SHITTY_OSC_TAG}"
    local __shitty_input=$'\e]133;B'"${__SHITTY_OSC_TAG}"
    if [[ ${PS1-} != *${__shitty_start}* || ${PS1-} != *${__shitty_input}* ]]; then
      PS1=$'%{\e]133;A'"${__SHITTY_OSC_TAG}"$'\a%}'"${PS1-'%m%# '}"$'%{\e]133;B'"${__SHITTY_OSC_TAG}"$'\a%}'
    fi
    if [[ ${PS2-} != *$'\e]133;P;k=c'"${__SHITTY_OSC_TAG}"* || ${PS2-} != *${__shitty_input}* ]]; then
      PS2=$'%{\e]133;P;k=c'"${__SHITTY_OSC_TAG}"$'\a%}'"${PS2-'%_> '}"$'%{\e]133;B'"${__SHITTY_OSC_TAG}"$'\a%}'
    fi
    return ${__shitty_status}
  }

  # Alt+Enter is the private transport for a literal composer newline. zsh
  # remains the buffer owner; the frontend never predicts this edit.
  __shitty_insert_newline() {
    LBUFFER+=$'\n'
  }

  # Ghostty tags both ZLE continuation rows and completion listings as input.
  # Report only the bounded logical line count; command text remains private.
  __shitty_report_zle_state() {
    local __shitty_without_newlines=${BUFFER//$'\n'/}
    local -i __shitty_lines=$(( ${#BUFFER} - ${#__shitty_without_newlines} + 1 ))
    printf '\e]133;S;lines=%d%s\a' ${__shitty_lines} "${__SHITTY_OSC_TAG}"
  }

  autoload -Uz add-zle-hook-widget
  zle -N __shitty_insert_newline
  bindkey -M emacs $'\e\r' __shitty_insert_newline
  bindkey -M viins $'\e\r' __shitty_insert_newline
  add-zle-hook-widget line-pre-redraw __shitty_report_zle_state

  typeset -ga precmd_functions preexec_functions
  precmd_functions=(
    __shitty_precmd_start
    ${precmd_functions:#(__shitty_precmd_start|__shitty_wrap_prompts)}
    __shitty_wrap_prompts
  )
  preexec_functions=(
    __shitty_preexec
    ${preexec_functions:#__shitty_preexec}
  )
fi
