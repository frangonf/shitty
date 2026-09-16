#!/usr/bin/env zsh
# shitty zsh integration. This file is used as a temporary interactive .zshrc.
# It observes shell boundaries only; terminal bytes still flow unchanged to Ghostty.

__shitty_temp_zdotdir=${SHITTY_TEMP_ZDOTDIR-}
ZDOTDIR=${SHITTY_USER_ZDOTDIR:-${HOME}}
unset SHITTY_TEMP_ZDOTDIR SHITTY_USER_ZDOTDIR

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
    printf '\e]133;D;%d\a\e]7;file://%s%s\a' \
      ${__shitty_status} "${HOST:-localhost}" "${REPLY}"
    return ${__shitty_status}
  }

  __shitty_preexec() {
    printf '\e]133;C\a'
  }

  __shitty_wrap_prompts() {
    local __shitty_status=$?
    if [[ ${PS1-} != *$'\e]133;A\a'* || ${PS1-} != *$'\e]133;B\a'* ]]; then
      PS1=$'%{\e]133;A\a%}'"${PS1-'%m%# '}"$'%{\e]133;B\a%}'
    fi
    if [[ ${PS2-} != *$'\e]133;P;k=c\a'* || ${PS2-} != *$'\e]133;B\a'* ]]; then
      PS2=$'%{\e]133;P;k=c\a%}'"${PS2-'%_> '}"$'%{\e]133;B\a%}'
    fi
    return ${__shitty_status}
  }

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
