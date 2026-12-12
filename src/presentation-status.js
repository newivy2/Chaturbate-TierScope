import { buildAcquisitionStatusModel, buildFreshnessModel } from './status-model.js';
import { renderStatus } from './status-view.js';

export function updateMiniFreshness(status) {
    var element = document.getElementById('mini-freshness');
    if (element) renderStatus(element, buildFreshnessModel(status));
}

export function updateAcquisitionStatus(status) {
    updateMiniFreshness(status);
    var element = document.getElementById('acquisition-status');
    if (element) renderStatus(element, buildAcquisitionStatusModel(status));
}
