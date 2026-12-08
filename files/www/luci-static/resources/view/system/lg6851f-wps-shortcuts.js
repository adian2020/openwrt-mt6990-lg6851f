'use strict';
'require form';
'require view';

const gestures = [
	['press1', '单按'], ['press2', '连按 2 次'], ['press3', '连按 3 次'],
	['press4', '连按 4 次'], ['press5', '连按 5 次'], ['hold', '长按']
];

const actions = [
	['none', '无操作'], ['wps', 'WPS 配对'],
	['openclash_on', '开启 OpenClash'], ['openclash_off', '关闭 OpenClash'],
	['openclash_next', 'OpenClash 切换到下一节点'],
	['fan_cycle', '循环切换风扇档位'], ['fan_auto', '风扇恢复自动'],
	['fan_quiet', '风扇切换到安静档'], ['fan_standard', '风扇切换到标准档'],
	['fan_strong', '风扇切换到强风档'], ['reboot', '重启路由器']
];

return view.extend({
	render() {
		const map = new form.Map('lg6851f_wps_shortcuts', 'WPS快捷键',
			'相邻两次按键间隔不超过约 0.65 秒时计为连按。按住至少 3 秒后松手，执行长按动作。');
		const section = map.section(form.NamedSection, 'main', 'shortcuts');
		const enabled = section.option(form.Flag, 'enabled', '启用快捷键', '关闭时使用原有的 WPS 按键功能。');
		enabled.default = '0';
		for (const [key, label] of gestures) {
			const item = section.option(form.ListValue, key, label);
			for (const [value, text] of actions)
				item.value(value, text);
			item.default = key === 'press1' ? 'wps' : 'none';
			item.rmempty = false;
			item.depends('enabled', '1');
		}

		const group = section.option(form.Value, 'clash_group', 'OpenClash 策略组',
			'填写控制台里可手动选择节点的策略组名称。快捷键将在该组的代理节点之间循环。');
		group.placeholder = '例如 节点选择';
		group.rmempty = false;
		for (const [key] of gestures)
			group.depends({ enabled: '1', [key]: 'openclash_next' });

		return map.render();
	}
});
