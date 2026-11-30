include $(TOPDIR)/rules.mk
include $(INCLUDE_DIR)/kernel.mk

PKG_NAME:=lg6851f-cpufreq
PKG_RELEASE:=1
PKG_LICENSE:=GPL-2.0-only
PRO_CPU_SOURCE:=$(TOPDIR)/pro-source/drivers/lg6851f_cpufreq_hw.c
PKG_FILE_DEPENDS:=$(PRO_CPU_SOURCE)

include $(INCLUDE_DIR)/package.mk

define KernelPackage/lg6851f-cpufreq
  SUBMENU:=Other modules
  TITLE:=LG6851F firmware-backed CPU frequency controller
  DEPENDS:=@TARGET_mediatek_mt6990
  KCONFIG:=CONFIG_CPU_FREQ=y
  FILES:=$(PKG_BUILD_DIR)/lg6851f_cpufreq_hw.ko
  AUTOLOAD:=$(call AutoLoad,85,lg6851f_cpufreq_hw)
endef

define Build/Prepare
	test -s "$(PRO_CPU_SOURCE)"
	$(INSTALL_DIR) $(PKG_BUILD_DIR)
	$(CP) "$(PRO_CPU_SOURCE)" $(PKG_BUILD_DIR)/
	printf '%s\n' 'obj-m += lg6851f_cpufreq_hw.o' > $(PKG_BUILD_DIR)/Makefile
endef

define Build/Compile
	+$(KERNEL_MAKE) $(PKG_JOBS) M="$(PKG_BUILD_DIR)" modules
endef

$(eval $(call KernelPackage,lg6851f-cpufreq))
