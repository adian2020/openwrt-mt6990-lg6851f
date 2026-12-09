include $(TOPDIR)/rules.mk

LUCI_TITLE:=LuCI MT6990 integrated 5G modem management
LUCI_DESCRIPTION:=Manage the integrated MT6990 5G modem, cellular status, SMS, network mode and AT commands
LUCI_DEPENDS:=@TARGET_mediatek_mt6990 +luci-base +luci-app-pwmfan +rpcd-mod-ucode +rpcd-mod-iwinfo +ucode-mod-uci +ucode-mod-fs +ucode-mod-digest +ucode-mod-ubus +ucode-mod-uloop +lg6851f-modem-chain-only +iwinfo +curl +ca-bundle +coreutils-sha256sum +@LIBCURL_SMTP +@LIBCURL_HTTP
LUCI_PKGARCH:=all
LUCI_MINIFY_JS:=0
# Keep the donor stylesheet byte-identical for the firmware image check.
LUCI_MINIFY_CSS:=0
PKG_RELEASE:=39
PKG_BUILD_DEPENDS:=ucode/host

MODEM_RPC:=usr/share/rpcd/ucode/luci.modem5g
PKG_FILE_DEPENDS:=$(TOPDIR)/files/$(MODEM_RPC)

define Build/Prepare/luci-app-5gmodem
	$(INSTALL_DATA) $(TOPDIR)/files/$(MODEM_RPC) $(PKG_BUILD_DIR)/root/$(MODEM_RPC)
endef

PKG_LICENSE:=Apache-2.0
PKG_MAINTAINER:=OpenWrt MT6990 LG6851F integration

include $(TOPDIR)/feeds/luci/luci.mk

# call BuildPackage - OpenWrt buildroot signature
