function createModelsPageFeature({ React, rpc, askConfirm }) {
	// Connections live on the host's model page, independent of which plugins are mounted.
	function DecisionModels() {
		return h(Section, {title:"决策模型", defaultOpen:false}, h(DecisionEditor, {askConfirm, buttonClassName:"dsh-mpage-what"}));
	}

	return { DecisionModels, PageHead, AddChoice, Section, SaveBar, changesOf, leave, staging, staged, stage, usePage, saves };
