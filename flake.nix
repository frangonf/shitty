{
  description = "System libraries for shitty's Linux desktop builds";

  inputs.nixpkgs.url = "https://channels.nixos.org/nixpkgs-unstable/nixexprs.tar.zst";

  outputs =
    { nixpkgs, ... }:
    {
      # mise.toml owns the language toolchains. macOS uses its system frameworks.
      devShells = nixpkgs.lib.genAttrs [ "x86_64-linux" "aarch64-linux" ] (
        system:
        let
          pkgs = import nixpkgs { inherit system; };
        in
        {
          default = pkgs.mkShell {
            nativeBuildInputs = [ pkgs.pkg-config ];
            buildInputs = [
              pkgs.dbus
              pkgs.gtk3
              pkgs.libayatana-appindicator
              pkgs.librsvg
              pkgs.openssl
              pkgs.webkitgtk_4_1
              pkgs.xdotool
            ];
            # GTK aborts without these when the SSH key form opens a file picker.
            GSETTINGS_SCHEMA_DIR = "${pkgs.gtk3}/share/gsettings-schemas/${pkgs.gtk3.name}/glib-2.0/schemas";
          };
        }
      );
    };
}
